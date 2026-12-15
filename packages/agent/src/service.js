import fs from 'node:fs';
import { newId, now } from './store.js';
import { generateFingerprint, summarize, SUPPORTED_OS, setWebgl, details } from './fingerprint.js';
import { normalizeAdvanced } from './advanced.js';
import { parseProxy, parseProxyList, checkProxy, publicProxy } from './proxy.js';
import { profileDataDir } from './paths.js';
import { parseCookies, toJson, toNetscape } from './cookies.js';
import { httpError } from './launcher.js';
import { unpackXpi, removeExtensionFiles } from './extensions.js';
import { CATALOG, resolveXpiUrl, downloadXpi } from './catalog.js';
import { writeBackup, extractBackup, readBackupHeader, listFiles } from './backup.js';
import { extensionDir } from './extensions.js';
import path from 'node:path';
import { dataDir } from './paths.js';
import { PRESETS, cleanPurpose, cleanBookmarks, profileBookmarks, profileAdblock } from './presets.js';

const COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#8e4ec6', '#d6409f'];
const MAX_BULK = 1000;

/** Enlace del proveedor para cambiar la IP (proxies móviles/rotativos): solo http(s). */
/** Mueve una carpeta (reemplaza lo que hubiera en el destino, que no está en la base de datos). */
function moveDir(from, to) {
  if (!fs.existsSync(from)) {
    fs.mkdirSync(to, { recursive: true });
    return;
  }
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch {
    fs.cpSync(from, to, { recursive: true });
  }
}

function cleanRotateUrl(v) {
  const text = String(v || '').trim();
  if (!text) return '';
  let u;
  try {
    u = new URL(text);
  } catch {
    throw httpError(400, 'El enlace para cambiar la IP no es válido');
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw httpError(400, 'El enlace para cambiar la IP debe empezar por http:// o https://');
  return u.href;
}


/** Reglas de negocio de perfiles, carpetas y proxies. La API HTTP solo traduce a estas llamadas. */
export class Service {
  constructor(store, launcher, cloud = null) {
    this.store = store;
    this.launcher = launcher;
    this.cloud = cloud;
    if (cloud) {
      launcher.hooks = {
        beforeStart: (p, onLost) => cloud.beforeStart(p, onLost),
        afterStop: (p) => cloud.afterStop(p),
      };
    }
  }

  #requireCloud() {
    if (!this.cloud) throw httpError(501, 'Nube no disponible');
    return this.cloud;
  }

  // ---------- perfiles ----------

  view(p) {
    return {
      id: p.id,
      name: p.name,
      folderId: p.folderId || null,
      tags: p.tags,
      notes: p.notes,
      color: p.color,
      os: p.fingerprint.os,
      proxyId: p.proxyId || null,
      proxy: p.proxyInline ? publicProxy({ id: null, ...p.proxyInline }) : null,
      cloud: p.cloud
        ? {
            workspaceId: p.cloud.workspaceId,
            headVersion: p.cloud.headVersion || 0,
            syncedVersion: p.cloud.syncedVersion || 0,
            lock: p.cloud.lock || null,
            lastSyncAt: p.cloud.lastSyncAt || null,
            lastSyncError: p.cloud.lastSyncError || null,
          }
        : null,
      purpose: cleanPurpose(p.purpose),
      bookmarks: profileBookmarks(p),
      adblock: profileAdblock(p),
      startUrls: p.startUrls || [],
      extensionIds: p.extensionIds || [],
      fingerprint: summarize(p.fingerprint),
      advanced: normalizeAdvanced(p.advanced || {}),
      status: this.launcher.status(p.id),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      lastOpenedAt: p.lastOpenedAt || null,
      deletedAt: p.deletedAt || null,
    };
  }

  /** `workspace`: 'local' para los perfiles de este equipo, o el id de un espacio de la nube. */
  listProfiles(query = {}) {
    let list = this.store.listProfiles(query);
    if (query.workspace === 'local') list = list.filter((p) => !p.cloud);
    else if (query.workspace) list = list.filter((p) => p.cloud?.workspaceId === query.workspace);
    return list.map((p) => this.view(p));
  }

  getProfile(id) {
    const p = this.store.profile(id);
    if (!p) throw httpError(404, 'Perfil no encontrado');
    return p;
  }

  #checkRefs({ folderId, proxyId, extensionIds }, { cloud = false } = {}) {
    // Las carpetas de la nube las valida el servidor.
    if (!cloud && folderId && !this.store.folder(folderId)) throw httpError(400, 'La carpeta no existe');
    if (proxyId && !this.store.proxy(proxyId)) throw httpError(400, 'El proxy no existe');
    for (const id of extensionIds || []) if (!this.store.extension(id)) throw httpError(400, 'La extensión no existe');
  }

  async #buildProfile(input, index) {
    const name = String(input.name || '').trim();
    if (!name) throw httpError(400, 'El nombre es obligatorio');
    const os = input.os || 'windows';
    if (!SUPPORTED_OS.includes(os)) throw httpError(400, `Sistema no soportado: ${os}`);
    this.#checkRefs(input, { cloud: Boolean(input.workspaceId) });
    const profile = {
      id: newId(),
      name,
      folderId: input.folderId || null,
      tags: cleanTags(input.tags),
      notes: String(input.notes || ''),
      color: input.color || COLORS[index % COLORS.length],
      proxyId: input.proxyId || null,
      purpose: cleanPurpose(input.purpose),
      // Sin lista propia, los del uso elegido (se pueden editar después).
      bookmarks: cleanBookmarks(input.bookmarks ?? PRESETS[cleanPurpose(input.purpose)].bookmarks),
      adblock: typeof input.adblock === 'boolean' ? input.adblock : PRESETS[cleanPurpose(input.purpose)].adblock,
      startUrls: cleanUrls(input.startUrls),
      extensionIds: [...new Set(input.extensionIds || [])],
      fingerprint: await generateFingerprint(os),
      advanced: normalizeAdvanced(input.advanced || {}),
      createdAt: now(),
      updatedAt: now(),
    };
    if (input.webgl?.vendor && input.webgl?.renderer) profile.fingerprint = await setWebgl(profile.fingerprint, input.webgl.vendor, input.webgl.renderer);
    if (input.workspaceId) {
      // En la nube el proxy viaja cifrado dentro del perfil, para que lo use cualquier miembro.
      const proxy = profile.proxyId ? this.store.proxy(profile.proxyId) : null;
      profile.proxyInline = proxy ? proxyCopy(proxy) : null;
      profile.proxyId = null;
      profile.cloud = { workspaceId: input.workspaceId, headVersion: 0, syncedVersion: 0 };
    }
    return profile;
  }

  /** Proxy escrito a mano en el formulario: se guarda en la biblioteca y se asigna al perfil. */
  async #proxyFromText(input, label) {
    if (!input.proxyText?.trim()) return input;
    const created = await this.createProxy({ text: input.proxyText.trim(), type: input.proxyType, label });
    return { ...input, proxyId: created.id };
  }

  async createProfile(rawInput) {
    const input = await this.#proxyFromText(rawInput, rawInput.name);
    const profile = await this.#buildProfile(input, this.store.data.profiles.length);
    if (profile.cloud) await this.#requireCloud().createRemote(profile.cloud.workspaceId, profile);
    await this.store.mutate((d) => d.profiles.push(profile));
    await this.store.log('profile.create', { profileId: profile.id });
    return this.view(profile);
  }

  /**
   * Crea muchos perfiles de una vez. Los proxies se pueden pegar como texto (uno por línea):
   * se guardan y se reparten en orden, un proxy por perfil (o en ronda si hay menos proxies).
   */
  async bulkCreate({ count, namePrefix = 'Perfil', os = 'windows', folderId, tags, purpose, proxiesText, proxyType, workspaceId }) {
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1 || n > MAX_BULK) throw httpError(400, `La cantidad debe estar entre 1 y ${MAX_BULK}`);
    this.#checkRefs({ folderId }, { cloud: Boolean(workspaceId) });
    let proxyIds = [];
    let proxyErrors = [];
    if (proxiesText?.trim()) {
      const imported = await this.importProxies({ text: proxiesText, type: proxyType });
      proxyIds = imported.created.map((p) => p.id);
      proxyErrors = imported.errors;
    }
    const start = this.store.data.profiles.length;
    const profiles = [];
    for (let i = 0; i < n; i++) {
      profiles.push(
        await this.#buildProfile(
          {
            name: `${namePrefix} ${start + i + 1}`,
            os,
            folderId,
            tags,
            purpose,
            proxyId: proxyIds.length ? proxyIds[i % proxyIds.length] : null,
            workspaceId,
          },
          start + i,
        ),
      );
    }
    if (workspaceId) {
      const cloud = this.#requireCloud();
      for (const p of profiles) await cloud.createRemote(workspaceId, p);
    }
    await this.store.mutate((d) => d.profiles.push(...profiles));
    await this.store.log('profile.bulkCreate', {}, { count: n, proxies: proxyIds.length });
    return { created: profiles.map((p) => this.view(p)), proxyErrors };
  }

  async updateProfile(id, rawPatch) {
    const current = this.getProfile(id);
    const patch = await this.#proxyFromText(rawPatch, rawPatch.name || current.name);
    this.#checkRefs(patch, { cloud: Boolean(current.cloud) });
    const allowed = {};
    if (patch.name !== undefined) {
      if (!String(patch.name).trim()) throw httpError(400, 'El nombre es obligatorio');
      allowed.name = String(patch.name).trim();
    }
    if (patch.folderId !== undefined) allowed.folderId = patch.folderId || null;
    if (patch.proxyId !== undefined) allowed.proxyId = patch.proxyId || null;
    if (patch.tags !== undefined) allowed.tags = cleanTags(patch.tags);
    if (patch.notes !== undefined) allowed.notes = String(patch.notes);
    if (patch.color !== undefined) allowed.color = String(patch.color);
    if (patch.purpose !== undefined) allowed.purpose = cleanPurpose(patch.purpose);
    if (patch.bookmarks !== undefined) allowed.bookmarks = cleanBookmarks(patch.bookmarks);
    if (typeof patch.adblock === 'boolean') allowed.adblock = patch.adblock;
    if (patch.startUrls !== undefined) allowed.startUrls = cleanUrls(patch.startUrls);
    if (patch.extensionIds !== undefined) allowed.extensionIds = [...new Set(patch.extensionIds || [])];
    if (patch.advanced !== undefined) allowed.advanced = normalizeAdvanced(patch.advanced);
    // Cambiar de sistema operativo exige una huella nueva y coherente; cambiar la GPU, solo su parte WebGL.
    if (patch.os && patch.os !== current.fingerprint.os) {
      if (!SUPPORTED_OS.includes(patch.os)) throw httpError(400, `Sistema no soportado: ${patch.os}`);
      if (this.launcher.isRunning(id)) throw httpError(409, 'Cierra el perfil antes de cambiar su sistema');
      allowed.fingerprint = await generateFingerprint(patch.os);
    }
    if (patch.webgl?.vendor && patch.webgl?.renderer) {
      const base = allowed.fingerprint || current.fingerprint;
      if (patch.webgl.renderer !== base.config['webGl:renderer'] || patch.webgl.vendor !== base.config['webGl:vendor']) {
        if (this.launcher.isRunning(id)) throw httpError(409, 'Cierra el perfil antes de cambiar su GPU');
        allowed.fingerprint = await setWebgl(base, patch.webgl.vendor, patch.webgl.renderer);
      }
    }
    if (current.cloud) {
      if ('proxyId' in allowed) {
        const proxy = allowed.proxyId ? this.store.proxy(allowed.proxyId) : null;
        allowed.proxyInline = proxy ? proxyCopy(proxy) : null;
        allowed.proxyId = null;
      }
      const fields = Object.keys(allowed).map((k) => (k === 'proxyInline' ? 'proxy' : k));
      await this.#requireCloud().updateRemote(current.cloud.workspaceId, { ...current, ...allowed }, fields);
    }
    const p = await this.store.mutate((d) => {
      const p = d.profiles.find((x) => x.id === id);
      Object.assign(p, allowed, { updatedAt: now() });
      return p;
    });
    await this.store.log('profile.update', { profileId: id }, { fields: Object.keys(allowed) });
    return this.view(p);
  }

  /** Clona la configuración (carpeta, proxy, etiquetas, notas) con una huella NUEVA y sin datos. */
  async cloneProfile(id) {
    const src = this.getProfile(id);
    return this.createProfile({
      name: `${src.name} (copia)`,
      os: src.fingerprint.os,
      folderId: src.folderId,
      proxyId: src.proxyId,
      tags: src.tags,
      notes: src.notes,
      purpose: src.purpose,
      bookmarks: profileBookmarks(src),
      adblock: profileAdblock(src),
      startUrls: src.startUrls,
      extensionIds: src.extensionIds,
      workspaceId: src.cloud?.workspaceId,
    });
  }

  async regenerateFingerprint(id, os) {
    const src = this.getProfile(id);
    if (this.launcher.isRunning(id)) throw httpError(409, 'Cierra el perfil antes de cambiar su huella');
    const fingerprint = await generateFingerprint(os || src.fingerprint.os);
    if (src.cloud) await this.#requireCloud().updateRemote(src.cloud.workspaceId, { ...src, fingerprint }, ['fingerprint']);
    const p = await this.store.mutate((d) => {
      const p = d.profiles.find((x) => x.id === id);
      p.fingerprint = fingerprint;
      p.updatedAt = now();
      return p;
    });
    await this.store.log('profile.fingerprint', { profileId: id });
    return this.view(p);
  }

  async trashProfile(id) {
    const current = this.getProfile(id);
    if (this.launcher.isRunning(id)) await this.launcher.stop(id);
    if (current.cloud) {
      // En la nube la papelera vive en el servidor; aquí se quita la copia local.
      await this.#requireCloud().trashRemote(current.cloud.workspaceId, id);
      await this.#dropLocal(id);
      await this.store.log('profile.trash', { profileId: id });
      return { ...this.view(current), deletedAt: now() };
    }
    const p = await this.store.mutate((d) => {
      const p = d.profiles.find((x) => x.id === id);
      p.deletedAt = now();
      return p;
    });
    await this.store.log('profile.trash', { profileId: id });
    return this.view(p);
  }

  async restoreProfile(id) {
    if (!this.getProfile(id).deletedAt) throw httpError(409, 'El perfil no está en la papelera');
    const p = await this.store.mutate((d) => {
      const p = d.profiles.find((x) => x.id === id);
      delete p.deletedAt;
      return p;
    });
    await this.store.log('profile.restore', { profileId: id });
    return this.view(p);
  }

  async #dropLocal(id) {
    fs.rmSync(profileDataDir(id), { recursive: true, force: true });
    fs.rmSync(path.join(dataDir(), 'runtime', id), { recursive: true, force: true });
    await this.store.mutate((d) => {
      d.profiles = d.profiles.filter((x) => x.id !== id);
    });
  }

  // ---------- nube ----------

  /**
   * Trae los perfiles de un espacio: descifra sus datos y los guarda como perfiles locales con
   * marca de nube. La carpeta de datos se baja recién al abrir cada perfil.
   */
  async pullWorkspace(wsId) {
    const cloud = this.#requireCloud();
    const remote = await cloud.listRemote(wsId);
    const seen = new Set();
    const upserts = [];
    for (const r of remote) {
      seen.add(r.id);
      const secret = await cloud.openSecret(wsId, r.id, r.secret);
      upserts.push({ r, secret });
    }
    await this.store.mutate((d) => {
      for (const { r, secret } of upserts) {
        let p = d.profiles.find((x) => x.id === r.id);
        if (!p) {
          p = { id: r.id, extensionIds: [], createdAt: r.createdAt };
          d.profiles.push(p);
        }
        Object.assign(p, {
          name: r.name,
          folderId: r.folderId,
          tags: r.tags,
          color: r.color || p.color || COLORS[0],
          notes: secret.notes || '',
          purpose: cleanPurpose(secret.purpose),
          bookmarks: Array.isArray(secret.bookmarks) ? cleanBookmarks(secret.bookmarks) : undefined,
          adblock: typeof secret.adblock === 'boolean' ? secret.adblock : undefined,
          startUrls: secret.startUrls || [],
          fingerprint: secret.fingerprint,
          advanced: secret.advanced || undefined,
          proxyInline: secret.proxy || null,
          proxyId: null,
          updatedAt: r.updatedAt,
          cloud: { ...(p.cloud || {}), workspaceId: wsId, headVersion: r.headVersion, lock: r.lock },
        });
        delete p.deletedAt;
      }
    });
    // Perfiles que ya no están (borrados o sin permiso): se quita la copia local si no están abiertos.
    for (const p of this.store.data.profiles.filter((x) => x.cloud?.workspaceId === wsId && !seen.has(x.id))) {
      if (this.launcher.status(p.id) === 'stopped') await this.#dropLocal(p.id);
    }
    return this.listProfiles({ workspace: wsId });
  }

  /** Sube un perfil local a un espacio: crea el perfil en la nube y sube su carpeta de datos. */
  async uploadToCloud(id, { workspaceId, folderId }) {
    const cloud = this.#requireCloud();
    const src = this.getProfile(id);
    if (src.cloud) throw httpError(409, 'El perfil ya está en la nube');
    if (this.launcher.status(id) !== 'stopped') throw httpError(409, 'Cierra el perfil antes de subirlo');
    const proxy = src.proxyId ? this.store.proxy(src.proxyId) : null;
    const moved = { ...src, folderId: folderId || null, proxyInline: proxy ? proxyCopy(proxy) : null, proxyId: null };
    await cloud.createRemote(workspaceId, moved);
    moved.cloud = { workspaceId, headVersion: 0, syncedVersion: 0 };
    await cloud.beforeStart(moved);
    const r = await cloud.afterStop(moved);
    moved.cloud.syncedVersion = r.version;
    moved.cloud.headVersion = r.version;
    await this.store.mutate((d) => {
      const i = d.profiles.findIndex((x) => x.id === id);
      d.profiles[i] = moved;
    });
    await this.store.log('profile.uploadToCloud', { profileId: id }, { workspaceId, version: r.version });
    return this.view(moved);
  }

  async cloudTrash(wsId) {
    const cloud = this.#requireCloud();
    const list = await cloud.listRemote(wsId, { trash: true });
    return list.map((r) => ({ id: r.id, name: r.name, color: r.color, deletedAt: r.deletedAt, tags: r.tags }));
  }

  async cloudRestore(wsId, id) {
    await this.#requireCloud().restoreRemote(wsId, id);
    await this.pullWorkspace(wsId);
    return { ok: true };
  }

  async cloudPurge(wsId, id) {
    await this.#requireCloud().purgeRemote(wsId, id);
    return { ok: true };
  }

  async forceUnlock(id) {
    const p = this.getProfile(id);
    if (!p.cloud) throw httpError(409, 'Solo los perfiles de la nube tienen bloqueo');
    await this.#requireCloud().forceUnlock(p.cloud.workspaceId, id);
    await this.pullWorkspace(p.cloud.workspaceId);
    return { ok: true };
  }

  /** Borra para siempre un perfil que ya está en la papelera, incluida su carpeta de datos. */
  async purgeProfile(id) {
    if (!this.getProfile(id).deletedAt) throw httpError(409, 'Solo se borran para siempre perfiles de la papelera');
    fs.rmSync(profileDataDir(id), { recursive: true, force: true });
    fs.rmSync(path.join(dataDir(), 'runtime', id), { recursive: true, force: true });
    await this.store.mutate((d) => {
      d.profiles = d.profiles.filter((x) => x.id !== id);
    });
    await this.store.log('profile.purge', { profileId: id });
  }

  async purgeExpiredTrash() {
    for (const p of this.store.expiredTrash().filter((x) => !x.cloud)) await this.purgeProfile(p.id);
  }

  async exportCookies(id, format = 'json') {
    this.getProfile(id);
    const cookies = await this.launcher.withContext(id, (ctx) => ctx.cookies());
    await this.store.log('profile.cookies.export', { profileId: id }, { count: cookies.length, format });
    return format === 'netscape' ? toNetscape(cookies) : toJson(cookies);
  }

  async importCookies(id, { data, format }) {
    this.getProfile(id);
    let cookies;
    try {
      cookies = parseCookies(String(data || ''), format);
    } catch (e) {
      throw httpError(400, `Cookies inválidas: ${e.message}`);
    }
    await this.launcher.withContext(id, (ctx) => ctx.addCookies(cookies));
    await this.store.log('profile.cookies.import', { profileId: id }, { count: cookies.length });
    return { imported: cookies.length };
  }

  // ---------- carpetas ----------

  async createFolder({ name }) {
    if (!String(name || '').trim()) throw httpError(400, 'El nombre es obligatorio');
    const folder = { id: newId(), name: String(name).trim(), createdAt: now() };
    await this.store.mutate((d) => d.folders.push(folder));
    return folder;
  }

  async renameFolder(id, { name }) {
    if (!this.store.folder(id)) throw httpError(404, 'Carpeta no encontrada');
    if (!String(name || '').trim()) throw httpError(400, 'El nombre es obligatorio');
    return this.store.mutate((d) => {
      const f = d.folders.find((x) => x.id === id);
      f.name = String(name).trim();
      return f;
    });
  }

  /** Borra la carpeta; sus perfiles quedan sin carpeta. */
  async deleteFolder(id) {
    if (!this.store.folder(id)) throw httpError(404, 'Carpeta no encontrada');
    await this.store.mutate((d) => {
      d.folders = d.folders.filter((f) => f.id !== id);
      for (const p of d.profiles) if (p.folderId === id) p.folderId = null;
    });
  }

  // ---------- proxies ----------

  listProxies() {
    const usage = {};
    for (const p of this.store.data.profiles) if (p.proxyId && !p.deletedAt) usage[p.proxyId] = (usage[p.proxyId] || 0) + 1;
    return this.store.data.proxies.map((p) => ({ ...publicProxy(p), profileCount: usage[p.id] || 0 }));
  }

  async createProxy(input) {
    let parsed;
    try {
      parsed = input.text ? parseProxy(input.text, input.type) : parseProxy(`${input.type || 'http'}://${input.host}:${input.port}`);
    } catch (e) {
      throw httpError(400, e.message);
    }
    if (!input.text && input.username) Object.assign(parsed, { username: input.username, password: input.password || '' });
    const proxy = { id: newId(), label: String(input.label || ''), ...parsed, rotateUrl: cleanRotateUrl(input.rotateUrl), createdAt: now() };
    await this.store.mutate((d) => d.proxies.push(proxy));
    return publicProxy(proxy);
  }

  async importProxies({ text, type }) {
    const { proxies, errors } = parseProxyList(String(text || ''), type || 'http');
    const created = proxies.map((p) => ({ id: newId(), label: '', ...p, createdAt: now() }));
    await this.store.mutate((d) => d.proxies.push(...created));
    return { created: created.map(publicProxy), errors };
  }

  async updateProxy(id, patch) {
    if (!this.store.proxy(id)) throw httpError(404, 'Proxy no encontrado');
    const changes = {};
    if (patch.label !== undefined) changes.label = String(patch.label);
    if (patch.rotateUrl !== undefined) changes.rotateUrl = cleanRotateUrl(patch.rotateUrl);
    // Edición por campos: la contraseña vacía conserva la guardada.
    if (patch.host !== undefined && !patch.text) {
      const current = this.store.proxy(id);
      try {
        Object.assign(changes, parseProxy(`${patch.type || current.type}://${patch.host}:${patch.port}`));
      } catch (e) {
        throw httpError(400, e.message);
      }
      changes.username = String(patch.username || '');
      changes.password = patch.password ? String(patch.password) : changes.username ? current.password : '';
      changes.status = undefined;
    }
    if (patch.text) {
      try {
        Object.assign(changes, parseProxy(patch.text, patch.type));
      } catch (e) {
        throw httpError(400, e.message);
      }
      changes.status = undefined;
    }
    const p = await this.store.mutate((d) => {
      const p = d.proxies.find((x) => x.id === id);
      Object.assign(p, changes);
      return p;
    });
    return publicProxy(p);
  }

  /** Borra el proxy; los perfiles que lo usaban quedan sin proxy. */
  async deleteProxy(id) {
    if (!this.store.proxy(id)) throw httpError(404, 'Proxy no encontrado');
    await this.store.mutate((d) => {
      d.proxies = d.proxies.filter((p) => p.id !== id);
      for (const p of d.profiles) if (p.proxyId === id) p.proxyId = null;
    });
  }

  /**
   * Proxies móviles o rotativos: abre su «enlace para cambiar IP» (lo da el proveedor) y vuelve a
   * comprobar la IP de salida.
   */
  async rotateProxy(id) {
    const proxy = this.store.proxy(id);
    if (!proxy) throw httpError(404, 'Proxy no encontrado');
    if (!proxy.rotateUrl) throw httpError(400, 'Este proxy no tiene enlace para cambiar la IP');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const r = await fetch(proxy.rotateUrl, { signal: ctrl.signal });
      if (!r.ok) throw new Error(`El proveedor respondió HTTP ${r.status}`);
    } catch (e) {
      throw httpError(502, e.name === 'AbortError' ? 'El enlace para cambiar la IP no respondió' : e.message);
    } finally {
      clearTimeout(timer);
    }
    return this.checkProxy(id);
  }

  async checkProxy(id) {
    const proxy = this.store.proxy(id);
    if (!proxy) throw httpError(404, 'Proxy no encontrado');
    const status = await checkProxy(proxy);
    await this.store.mutate((d) => {
      const p = d.proxies.find((x) => x.id === id);
      if (p) p.status = status;
    });
    return status;
  }

  // ---------- copia para llevar a otro equipo ----------

  /** Perfiles que entran en una copia: los locales que no están en la papelera (los de la nube ya viajan por la nube). */
  #backupProfiles(profileIds) {
    const all = this.store.data.profiles.filter((p) => !p.deletedAt && !p.cloud);
    if (!profileIds?.length) return all;
    const want = new Set(profileIds);
    return all.filter((p) => want.has(p.id));
  }

  /** Lista para elegir qué exportar: cada perfil local con su tamaño y si está abierto. */
  backupInfo() {
    const profiles = this.#backupProfiles().map((p) => {
      const dir = profileDataDir(p.id);
      let bytes = 0;
      for (const f of listFiles(dir)) {
        try {
          bytes += fs.statSync(path.join(dir, f)).size;
        } catch {
          /* desapareció mientras se contaba */
        }
      }
      const v = this.view(p);
      return { id: p.id, name: p.name, purpose: v.purpose, color: p.color, tags: p.tags || [], bytes, running: this.launcher.status(p.id) !== 'stopped' };
    });
    return { profiles, bytes: profiles.reduce((a, p) => a + p.bytes, 0) };
  }

  /**
   * Exporta perfiles (todos si no se indica) tal cual, con sus proxies, carpetas y extensiones, a
   * un archivo cifrado con contraseña. Los perfiles tienen que estar cerrados: con la ventana
   * abierta Firefox está escribiendo cookies y sesiones y la copia saldría a medias.
   */
  async exportBackup({ file, password, profileIds }) {
    if (!file || !path.isAbsolute(String(file))) throw httpError(400, 'Elige dónde guardar la copia');
    if (Array.isArray(profileIds) && !profileIds.length) throw httpError(400, 'Elige al menos un perfil');
    const profiles = this.#backupProfiles(profileIds);
    if (!profiles.length) throw httpError(400, 'No hay perfiles para exportar');
    const open = profiles.filter((p) => this.launcher.status(p.id) !== 'stopped');
    if (open.length) throw httpError(409, `Cierra estos perfiles antes de exportar: ${open.map((p) => p.name).join(', ')}`);

    const d = this.store.data;
    const proxyIds = new Set(profiles.map((p) => p.proxyId).filter(Boolean));
    const folderIds = new Set(profiles.map((p) => p.folderId).filter(Boolean));
    const extIds = new Set([...profiles.flatMap((p) => p.extensionIds || []), ...d.extensions.filter((e) => e.allProfiles).map((e) => e.id)]);
    const manifest = {
      app: 'MelCamu7',
      exportedAt: now(),
      profiles,
      proxies: d.proxies.filter((p) => proxyIds.has(p.id)),
      folders: d.folders.filter((f) => folderIds.has(f.id)),
      extensions: d.extensions.filter((e) => extIds.has(e.id)),
    };
    const items = [{ name: 'manifest.json', buffer: Buffer.from(JSON.stringify(manifest)) }];
    for (const p of profiles) {
      const dir = profileDataDir(p.id);
      for (const f of listFiles(dir)) items.push({ name: `profiles/${p.id}/${f}`, file: path.join(dir, f) });
    }
    for (const e of manifest.extensions) {
      const dir = extensionDir(e.id);
      for (const f of listFiles(dir)) items.push({ name: `extensions/${e.id}/${f}`, file: path.join(dir, f) });
    }
    try {
      const bytes = await writeBackup(String(file), password, items, { profiles: profiles.length });
      await this.store.log('backup.export', {}, { profiles: profiles.length, bytes });
      return { file: String(file), bytes, profiles: profiles.length };
    } catch (e) {
      throw httpError(e.status || 400, e.message);
    }
  }

  /** Lee la cabecera de una copia sin descifrarla (para mostrar qué trae antes de pedir la contraseña). */
  backupHeader({ file }) {
    try {
      const { header } = readBackupHeader(String(file));
      return { createdAt: header.createdAt, profiles: header.profiles };
    } catch (e) {
      throw httpError(400, e.message);
    }
  }

  /**
   * Importa una copia. Los perfiles activos que ya existen en este equipo (mismo id) no se tocan; los
   * que están en la papelera se sustituyen por los de la copia; los demás se añaden con sus datos,
   * proxies, carpetas y extensiones.
   */
  async importBackup({ file, password }) {
    if (!file || !path.isAbsolute(String(file))) throw httpError(400, 'Elige el archivo de la copia');
    const staging = path.join(dataDir(), 'runtime', `import-${newId()}`);
    let manifest;
    try {
      ({ manifest } = await extractBackup(String(file), password, staging));
    } catch (e) {
      throw httpError(400, e.message);
    }
    try {
      const d = this.store.data;
      const have = (list, id) => list.some((x) => x.id === id);
      // Extensiones: si ya está la misma (por id o por id de Gecko) se usa la de aquí.
      const extMap = {};
      const newExts = [];
      for (const e of manifest.extensions || []) {
        const same = d.extensions.find((x) => x.id === e.id || (e.geckoId && x.geckoId === e.geckoId));
        if (same) extMap[e.id] = same.id;
        else {
          extMap[e.id] = e.id;
          newExts.push(e);
        }
      }
      const newProxies = (manifest.proxies || []).filter((p) => !have(d.proxies, p.id));
      const newFolders = (manifest.folders || []).filter((f) => !have(d.folders, f.id));
      const imported = [];
      const skipped = [];
      const restored = [];
      for (const p of manifest.profiles || []) {
        const existing = d.profiles.find((x) => x.id === p.id);
        // Activo en este equipo: no se pisa (podría tener datos más nuevos).
        if (existing && !existing.deletedAt) {
          skipped.push(p.name);
          continue;
        }
        // En la papelera: se sustituye por el de la copia (es lo que se quiere recuperar).
        if (existing) restored.push(p.name);
        imported.push({ ...p, extensionIds: (p.extensionIds || []).map((id) => extMap[id]).filter(Boolean), cloud: undefined, deletedAt: undefined, lastOpenedAt: p.lastOpenedAt || null });
      }
      const replaceIds = new Set(imported.map((p) => p.id));
      // Archivos primero (si algo falla, la base de datos queda como estaba).
      for (const e of newExts) moveDir(path.join(staging, 'extensions', e.id), extensionDir(e.id));
      for (const p of imported) moveDir(path.join(staging, 'profiles', p.id), profileDataDir(p.id));
      await this.store.mutate((db) => {
        db.extensions.push(...newExts);
        db.proxies.push(...newProxies);
        db.folders.push(...newFolders);
        db.profiles = db.profiles.filter((p) => !replaceIds.has(p.id));
        db.profiles.push(...imported);
      });
      await this.store.log('backup.import', {}, { profiles: imported.length, restored: restored.length, skipped: skipped.length });
      return { imported: imported.length, restored, skipped, proxies: newProxies.length, extensions: newExts.length, folders: newFolders.length };
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }

  // ---------- extensiones ----------

  listExtensions() {
    const usage = {};
    for (const p of this.store.data.profiles) {
      if (p.deletedAt) continue;
      for (const id of p.extensionIds || []) usage[id] = (usage[id] || 0) + 1;
    }
    return this.store.data.extensions.map((e) => ({ ...e, profileCount: usage[e.id] || 0 }));
  }

  /** Instala un .xpi enviado en base64. Si ya existe uno con el mismo id de Gecko, lo actualiza. */
  async installExtension({ fileName, dataBase64, allProfiles = false }) {
    if (!dataBase64) throw httpError(400, 'Falta el archivo');
    return this.#installBuffer(Buffer.from(String(dataBase64), 'base64'), { fileName, allProfiles });
  }

  /** Extensiones recomendadas, marcando las que ya están instaladas. */
  extensionCatalog() {
    const installed = new Set(this.store.data.extensions.map((e) => e.source?.slug).filter(Boolean));
    return CATALOG.map((c) => ({ ...c, installed: installed.has(c.slug) }));
  }

  /**
   * Instala desde addons.mozilla.org (nombre del catálogo o página de la extensión) o desde un
   * enlace https a un .xpi. `fetchImpl` solo se cambia en las pruebas.
   */
  async installExtensionFromUrl({ url, allProfiles = false }, fetchImpl = fetch) {
    let resolved, buffer;
    try {
      resolved = await resolveXpiUrl(url, fetchImpl);
      buffer = await downloadXpi(resolved.url, { fetchImpl });
    } catch (e) {
      throw httpError(400, e.message);
    }
    const fileName = decodeURIComponent(new URL(resolved.url).pathname.split('/').pop() || '');
    return this.#installBuffer(buffer, { fileName, allProfiles, source: { slug: resolved.slug, url: String(url).trim() } });
  }

  async #installBuffer(buffer, { fileName, allProfiles = false, source = null }) {
    const tmpId = newId();
    let meta;
    try {
      meta = unpackXpi(buffer, tmpId);
    } catch (e) {
      throw httpError(400, e.message);
    }
    const existing = meta.geckoId && this.store.data.extensions.find((e) => e.geckoId === meta.geckoId);
    if (existing) {
      removeExtensionFiles(existing.id);
      unpackXpi(buffer, existing.id);
      removeExtensionFiles(tmpId);
      const ext = await this.store.mutate((d) => {
        const e = d.extensions.find((x) => x.id === existing.id);
        Object.assign(e, { name: meta.name, version: meta.version, fileName: fileName || e.fileName, ...(source ? { source } : {}), updatedAt: now() });
        return e;
      });
      await this.store.log('extension.update', {}, { extensionId: ext.id, name: ext.name });
      return { ...ext, updated: true };
    }
    const ext = { id: tmpId, ...meta, fileName: String(fileName || ''), ...(source ? { source } : {}), allProfiles: Boolean(allProfiles), createdAt: now() };
    await this.store.mutate((d) => d.extensions.push(ext));
    await this.store.log('extension.install', {}, { extensionId: ext.id, name: ext.name });
    return ext;
  }

  async updateExtension(id, { allProfiles }) {
    if (!this.store.extension(id)) throw httpError(404, 'Extensión no encontrada');
    return this.store.mutate((d) => {
      const e = d.extensions.find((x) => x.id === id);
      if (allProfiles !== undefined) e.allProfiles = Boolean(allProfiles);
      return e;
    });
  }

  /** Deja la extensión exactamente en los perfiles indicados (se quita de los demás). */
  async assignExtension(id, { profileIds }) {
    if (!this.store.extension(id)) throw httpError(404, 'Extensión no encontrada');
    if (!Array.isArray(profileIds)) throw httpError(400, 'Falta la lista de perfiles');
    const wanted = new Set(profileIds);
    for (const pid of wanted) if (!this.store.profile(pid)) throw httpError(400, 'Uno de los perfiles no existe');
    await this.store.mutate((d) => {
      for (const p of d.profiles) {
        if (p.deletedAt) continue;
        const list = (p.extensionIds || []).filter((x) => x !== id);
        if (wanted.has(p.id)) list.push(id);
        p.extensionIds = list;
      }
    });
    await this.store.log('extension.assign', {}, { extensionId: id, profiles: wanted.size });
    return this.listExtensions().find((e) => e.id === id);
  }

  /** Borra la extensión de la biblioteca y la quita de todos los perfiles. */
  async deleteExtension(id) {
    const ext = this.store.extension(id);
    if (!ext) throw httpError(404, 'Extensión no encontrada');
    await this.store.mutate((d) => {
      d.extensions = d.extensions.filter((e) => e.id !== id);
      for (const p of d.profiles) if (p.extensionIds) p.extensionIds = p.extensionIds.filter((x) => x !== id);
    });
    removeExtensionFiles(id);
    await this.store.log('extension.delete', {}, { extensionId: id, name: ext.name });
  }

  fingerprintDetails(id) {
    const p = this.getProfile(id);
    return { ...details(p.fingerprint), advanced: normalizeAdvanced(p.advanced || {}) };
  }

  /** Prueba un proxy escrito a mano sin guardarlo. */
  async testProxyText({ text, type }) {
    let parsed;
    try {
      parsed = parseProxy(String(text || ''), type || 'http');
    } catch (e) {
      throw httpError(400, e.message);
    }
    if (!parsed) throw httpError(400, 'Escribe un proxy');
    return checkProxy(parsed);
  }

  activity({ profileId, limit = 200 } = {}) {
    const list = profileId ? this.store.data.activity.filter((a) => a.profileId === profileId) : this.store.data.activity;
    return list.slice(-Math.min(Number(limit) || 200, 1000)).reverse();
  }
}

/** Copia del proxy para guardarla dentro de un perfil de la nube (sin id de la biblioteca local). */
function proxyCopy(p) {
  return { type: p.type, host: p.host, port: p.port, username: p.username || '', password: p.password || '', label: p.label || '' };
}

function cleanTags(tags) {
  const list = Array.isArray(tags) ? tags : String(tags || '').split(',');
  return [...new Set(list.map((t) => String(t).trim()).filter(Boolean))];
}

function cleanUrls(urls) {
  const list = Array.isArray(urls) ? urls : String(urls || '').split(/\r?\n/);
  return list
    .map((u) => String(u).trim())
    .filter(Boolean)
    .map((u) => (/^[a-z]+:\/\//i.test(u) ? u : `https://${u}`))
    .filter((u) => {
      try {
        const { protocol } = new URL(u);
        return protocol === 'http:' || protocol === 'https:';
      } catch {
        return false;
      }
    });
}
