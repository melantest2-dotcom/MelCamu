import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const TRASH_DAYS = 7;
const ACTIVITY_LIMIT = 5000;

const empty = () => ({ version: 1, folders: [], proxies: [], profiles: [], extensions: [], activity: [] });

export const newId = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

/**
 * Almacén local en un archivo JSON. Cada escritura es atómica (archivo temporal + rename)
 * y las escrituras se encolan para que nunca se pisen entre sí.
 */
export class Store {
  constructor(file) {
    this.file = file;
    this.data = this.#load();
    this.queue = Promise.resolve();
  }

  #load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { ...empty(), ...raw };
    } catch (e) {
      if (e.code === 'ENOENT') return empty();
      // Archivo dañado: se guarda una copia para no perderlo y se empieza limpio.
      const backup = `${this.file}.corrupt-${Date.now()}`;
      fs.copyFileSync(this.file, backup);
      console.error(`db.json dañado; copia guardada en ${backup}`);
      return empty();
    }
  }

  /** Aplica un cambio y lo guarda en disco. Devuelve lo que devuelva `fn`. */
  async mutate(fn) {
    const result = fn(this.data);
    const snapshot = JSON.stringify(this.data, null, 2);
    this.queue = this.queue.then(() => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, snapshot);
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
