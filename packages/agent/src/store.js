import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isSealed, sealString, openString } from './secrets.js';

export const TRASH_DAYS = 7;
const ACTIVITY_LIMIT = 5000;

const empty = () => ({ version: 1, folders: [], proxies: [], profiles: [], extensions: [], activity: [] });

export const newId = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

/** Aplica `fn` a cada credencial guardada (contraseñas de proxy y token de la nube) sin tocar el original. */
function mapSecrets(data, fn) {
  const out = { ...data };
  out.proxies = data.proxies.map((p) => (p.password ? { ...p, password: fn(p.password) } : p));
  out.profiles = data.profiles.map((p) => (p.proxyInline?.password ? { ...p, proxyInline: { ...p.proxyInline, password: fn(p.proxyInline.password) } } : p));
  if (data.cloud?.token) out.cloud = { ...data.cloud, token: fn(data.cloud.token) };
  return out;
}

/**
 * Almacén local en un archivo JSON. Cada escritura es atómica (archivo temporal + rename)
 * y las escrituras se encolan para que nunca se pisen entre sí.
 *
 * Con `keys`, las credenciales se guardan cifradas (AES-256-GCM) y en memoria están descifradas.
 * Sin `keys` (solo pruebas) se guardan tal cual.
 */
export class Store {
  constructor(file, { keys = null } = {}) {
    this.file = file;
    this.keys = keys;
    this.queue = Promise.resolve();
    this.data = this.#load();
  }

  #open(value) {
    if (!isSealed(value) || !this.keys) return value;
    for (const [i, key] of [this.keys.primary, ...this.keys.fallbacks].entries()) {
      try {
        const text = openString(key, value);
        if (i > 0) this.needsResave = true; // estaba con la clave de respaldo: se vuelve a guardar con la principal
        return text;
      } catch {
        /* probar la siguiente clave */
      }
    }
    // Sin clave válida se conserva el dato cifrado (no se pierde); el usuario tendrá que volver a escribirlo.
    console.error('No se pudo descifrar una credencial guardada; vuelve a escribirla.');
    return value;
  }

  #seal(value) {
    return !this.keys || isSealed(value) ? value : sealString(this.keys.primary, value);
  }

  #load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const data = { ...empty(), ...raw };
      const plain = this.keys ? mapSecrets(data, (v) => this.#open(v)) : data;
      // Migración: lo que estaba en texto plano o con la clave de respaldo se guarda cifrado con la principal.
      if (this.keys && (this.needsResave || this.#hasPlainSecrets(data))) {
        queueMicrotask(() => this.mutate(() => {}).catch(() => {}));
      }
      return plain;
    } catch (e) {
      if (e.code === 'ENOENT') return empty();
      // Archivo dañado: se guarda una copia para no perderlo y se empieza limpio.
      const backup = `${this.file}.corrupt-${Date.now()}`;
      fs.copyFileSync(this.file, backup);
      console.error(`db.json dañado; copia guardada en ${backup}`);
      return empty();
    }
  }

  #hasPlainSecrets(data) {
    let plain = false;
    mapSecrets(data, (v) => ((plain ||= !isSealed(v)), v));
    return plain;
  }

  /** Aplica un cambio y lo guarda en disco. Devuelve lo que devuelva `fn`. */
  async mutate(fn) {
    const result = fn(this.data);
    const snapshot = JSON.stringify(this.keys ? mapSecrets(this.data, (v) => this.#seal(v)) : this.data, null, 2);
    this.queue = this.queue.then(() => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, snapshot, { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    });
    await this.queue;
    return result;
  }

  async log(action, target = {}, details = undefined) {
    await this.mutate((d) => {
      d.activity.push({ id: newId(), at: now(), action, ...target, ...(details ? { details } : {}) });
      if (d.activity.length > ACTIVITY_LIMIT) d.activity.splice(0, d.activity.length - ACTIVITY_LIMIT);
    });
  }

  // ---------- consultas ----------

  profile(id) {
    return this.data.profiles.find((p) => p.id === id);
  }

  proxy(id) {
    return this.data.proxies.find((p) => p.id === id);
  }

  folder(id) {
    return this.data.folders.find((f) => f.id === id);
  }

  extension(id) {
    return this.data.extensions.find((e) => e.id === id);
  }

  /** Extensiones que se cargan en un perfil: las marcadas para todos más las asignadas a él. */
  extensionsFor(profile) {
    const own = new Set(profile.extensionIds || []);
    return this.data.extensions.filter((e) => e.allProfiles || own.has(e.id));
  }

  listProfiles({ trash = false, folderId, tag, q } = {}) {
    const needle = q?.toLowerCase();
    return this.data.profiles.filter((p) => {
      if (Boolean(p.deletedAt) !== trash) return false;
      if (folderId && p.folderId !== folderId) return false;
      if (tag && !p.tags.includes(tag)) return false;
      if (needle && !`${p.name} ${p.notes} ${p.tags.join(' ')}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }

  /** Perfiles en la papelera con más de TRASH_DAYS días. */
  expiredTrash(at = Date.now()) {
    const limit = TRASH_DAYS * 24 * 60 * 60 * 1000;
    return this.data.profiles.filter((p) => p.deletedAt && at - Date.parse(p.deletedAt) > limit);
  }
}
