import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { CloudClient } from './client.js';
import * as C from './crypto.js';
import { uploadProfile, downloadProfile } from './sync.js';
import { dataDir, profileDataDir } from '../paths.js';
import { httpError } from '../launcher.js';

const RENEW_MS = 20_000;

/**
 * Conexión del agente con MelCamu7 Cloud: sesión, claves, espacios de trabajo, miembros y
 * sincronización de perfiles de la nube.
 *
 * La clave privada del usuario se guarda en este equipo cifrada con una «clave del equipo».
 * Con la app de escritorio, esa clave vive en el almacén seguro del sistema (DPAPI en Windows,
 * Llavero en macOS) y llega al agente por su entrada estándar. Si el agente se usa solo, cae a un
 * archivo local (`cloud-device.key`) legible únicamente por el usuario.
 */
export class Cloud {
  constructor(store, { deviceKey = null } = {}) {
    this.store = store;
    this.providedKey = deviceKey && deviceKey.length === 32 ? deviceKey : null;
    this.keyProtection = this.providedKey ? 'system' : 'file';
    this.privateKey = null;
    /** @type {Map<string, {map: Map<number, object>, current: object, role: string, name: string}>} */
    this.keys = new Map();
    this.renewTimers = new Map();
    this.#restore();
  }

  get state() {
    return this.store.data.cloud || null;
  }

  get client() {
    if (!this.state?.token) throw httpError(401, 'Inicia sesión en la nube');
    return new CloudClient(this.state.serverUrl, this.state.token);
  }

  #fileKeyPath() {
    return path.join(dataDir(), 'cloud-device.key');
  }

  #deviceKey() {
    if (this.providedKey) return this.providedKey;
    const file = this.#fileKeyPath();
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32), { mode: 0o600 });
    return fs.readFileSync(file);
  }

  #restore() {
    if (!this.state?.privateKey) return;
    const tryOpen = (key) => C.privateKeyFromDer(C.open(key, this.state.privateKey, 'melcamu7/device'));
    try {
      this.privateKey = tryOpen(this.#deviceKey());
    } catch {
      this.privateKey = null;
    }
    // Migración: la clave privada estaba protegida por el archivo y ahora hay almacén del sistema.
    if (!this.privateKey && this.providedKey && fs.existsSync(this.#fileKeyPath())) {
      try {
        this.privateKey = tryOpen(fs.readFileSync(this.#fileKeyPath()));
        this.store.data.cloud.privateKey = C.seal(this.providedKey, C.privateKeyToDer(this.privateKey), 'melcamu7/device');
        this.store.mutate(() => {}).then(() => fs.rmSync(this.#fileKeyPath(), { force: true }));
      } catch {
        this.privateKey = null;
      }
    }
  }

  status() {
    const s = this.state;
    return s?.token && this.privateKey
      ? {
          connected: true,
          serverUrl: s.serverUrl,
          email: s.user.email,
          userId: s.user.id,
          deviceName: s.deviceName,
          keyFingerprint: C.keyFingerprint(s.user.publicKey),
          twoFactorEnabled: Boolean(s.user.twoFactorEnabled),
          keyProtection: this.keyProtection,
        }
      : { connected: false, serverUrl: s?.serverUrl || '' };
  }

  async #setTwoFactor(enabled) {
    await this.store.mutate((d) => {
      if (d.cloud?.user) d.cloud.user.twoFactorEnabled = enabled;
    });
  }

  /** Paso 1: el servidor genera el secreto; la app lo muestra como código QR. */
  twoFactorSetup() {
    return this.client.post('/v1/auth/2fa/setup');
  }

  /** Paso 2: se confirma con un código de la app de autenticación; devuelve los códigos de recuperación. */
  async twoFactorEnable(code) {
    const r = await this.client.post('/v1/auth/2fa/enable', { code });
    await this.#setTwoFactor(true);
    return r;
  }

  async twoFactorDisable(code) {
    const r = await this.client.post('/v1/auth/2fa/disable', { code });
    await this.#setTwoFactor(false);
    return r;
  }

  async #saveSession(serverUrl, token, user, privateKey, deviceName) {
    this.privateKey = privateKey;
    this.keys.clear();
    await this.store.mutate((d) => {
      d.cloud = {
        serverUrl,
        token,
        user: { id: user.id, email: user.email, publicKey: user.publicKey, twoFactorEnabled: Boolean(user.twoFactorEnabled) },
        deviceId: d.cloud?.deviceId || crypto.randomUUID(),
        deviceName,
        privateKey: C.seal(this.#deviceKey(), C.privateKeyToDer(privateKey), 'melcamu7/device'),
      };
    });
    return this.status();
  }

  async register({ serverUrl, email, password }) {
    const c = new CloudClient(serverUrl);
    const salt = C.newSalt();
    const { authHash, encKey } = await C.deriveAccountKeys(password, salt);
    const keys = C.generateUserKeys(encKey);
    const deviceName = os.hostname();
    const r = await c.post('/v1/auth/register', { email, authHash, kdfSalt: salt, kdfParams: C.DEFAULT_KDF, ...keys, deviceName });
    return this.#saveSession(c.base, r.token, r.user, C.decryptPrivateKey(encKey, r.user.encryptedPrivateKey), deviceName);
  }

  async login({ serverUrl, email, password, totp }) {
    const c = new CloudClient(serverUrl);
    const pre = await c.post('/v1/auth/prelogin', { email });
    const { authHash, encKey } = await C.deriveAccountKeys(password, pre.kdfSalt, pre.kdfParams);
    const deviceName = os.hostname();
    const r = await c.post('/v1/auth/login', { email, authHash, deviceName, totp: totp || undefined });
    return this.#saveSession(c.base, r.token, r.user, C.decryptPrivateKey(encKey, r.user.encryptedPrivateKey), deviceName);
  }

  async logout() {
    try {
      await this.client.post('/v1/auth/logout');
    } catch {
      /* sin conexión: igual se borra la sesión local */
    }
    this.privateKey = null;
    this.keys.clear();
    await this.store.mutate((d) => {
      d.cloud = { serverUrl: d.cloud?.serverUrl || '', deviceId: d.cloud?.deviceId };
    });
  }

  #requireKeys() {
    if (!this.privateKey) throw httpError(401, 'Inicia sesión en la nube');
  }

  // ---------- espacios y claves ----------

  async workspaces() {
    this.#requireKeys();
    const list = await this.client.get('/v1/workspaces');
    for (const w of list) {
      const map = new Map();
      for (const k of w.keys) map.set(k.version, C.workspaceKeyset(C.unwrapKey(this.privateKey, this.state.user.publicKey, k.wrapped), k.version));
      this.keys.set(w.id, { map, current: map.get(w.keyVersion), role: w.role, name: w.name });
    }
    return list.map((w) => ({ id: w.id, name: w.name, role: w.role, keyVersion: w.keyVersion }));
  }

  async keysFor(wsId) {
    if (!this.keys.has(wsId)) await this.workspaces();
    const k = this.keys.get(wsId);
    if (!k?.current) throw httpError(404, 'Espacio no encontrado');
    return k;
  }

  async createWorkspace(name) {
    this.#requireKeys();
    const key = C.newWorkspaceKey();
    const ws = await this.client.post('/v1/workspaces', { name, wrappedKey: C.wrapKey(this.state.user.publicKey, key) });
    await this.workspaces();
    return ws;
  }

  members(wsId) {
    return this.client.get(`/v1/workspaces/${wsId}/members`);
  }

  /** Agrega a alguien que ya tiene cuenta: le envuelve todas las versiones de la clave del espacio. */
  async addMember(wsId, { email, role = 'member' }) {
    const { map } = await this.keysFor(wsId);
    const u = await this.client.get(`/v1/users/lookup?email=${encodeURIComponent(email)}`);
    const wrappedKeys = [...map.entries()].map(([version, ks]) => ({ version, wrapped: C.wrapKey(u.publicKey, ks.raw) }));
    await this.client.post(`/v1/workspaces/${wsId}/members`, { userId: u.id, role, wrappedKeys });
    return { id: u.id, email: u.email, keyFingerprint: C.keyFingerprint(u.publicKey) };
  }

  setRole(wsId, userId, role) {
    return this.client.patch(`/v1/workspaces/${wsId}/members/${userId}`, { role });
  }

  /** Quita un miembro y rota la clave para que no pueda leer lo que se suba después. */
  async removeMember(wsId, userId) {
    const { map } = await this.keysFor(wsId);
    await this.client.del(`/v1/workspaces/${wsId}/members/${userId}`);
    const members = await this.members(wsId);
    const next = Math.max(...map.keys()) + 1;
    const key = C.newWorkspaceKey();
    await this.client.post(`/v1/workspaces/${wsId}/keys`, {
      version: next,
      wrapped: members.map((m) => ({ userId: m.id, wrapped: C.wrapKey(m.publicKey, key) })),
    });
    await this.workspaces();
    return { keyVersion: next };
  }

  // ---------- carpetas ----------

  folders(wsId) {
    return this.client.get(`/v1/workspaces/${wsId}/folders`);
  }
  createFolder(wsId, name) {
    return this.client.post(`/v1/workspaces/${wsId}/folders`, { name });
  }
  renameFolder(wsId, id, name) {
    return this.client.patch(`/v1/workspaces/${wsId}/folders/${id}`, { name });
  }
  deleteFolder(wsId, id) {
    return this.client.del(`/v1/workspaces/${wsId}/folders/${id}`);
  }
  setFolderAccess(wsId, id, userIds) {
    return this.client.put(`/v1/workspaces/${wsId}/folders/${id}/access`, { userIds });
  }

  // ---------- perfiles ----------

  /** Datos del perfil que viajan cifrados. */
  async sealSecret(wsId, profile) {
    const { current } = await this.keysFor(wsId);
    return C.sealJson(
      current.meta,
      {
        fingerprint: profile.fingerprint,
        proxy: profile.proxyInline || null,
        notes: profile.notes || '',
        startUrls: profile.startUrls || [],
        purpose: profile.purpose || 'general',
        bookmarks: profile.bookmarks,
        adblock: profile.adblock,
        advanced: profile.advanced || null,
      },
      `profile/${profile.id}`,
    );
  }

  async openSecret(wsId, profileId, box) {
    const { map } = await this.keysFor(wsId);
    for (const ks of [...map.values()].reverse()) {
      try {
        return C.openJson(ks.meta, box, `profile/${profileId}`);
      } catch {
        /* probar la versión anterior de la clave */
      }
    }
    throw new Error('No se pudo descifrar el perfil');
  }

  listRemote(wsId, { trash = false } = {}) {
    return this.client.get(`/v1/workspaces/${wsId}/profiles${trash ? '?trash=1' : ''}`);
  }

  async createRemote(wsId, profile) {
    return this.client.post(`/v1/workspaces/${wsId}/profiles`, {
      id: profile.id,
      name: profile.name,
      folderId: profile.folderId || null,
      tags: profile.tags,
      color: profile.color,
      secret: await this.sealSecret(wsId, profile),
    });
  }

  async updateRemote(wsId, profile, fields) {
    const body = {};
    if (fields.includes('name')) body.name = profile.name;
    if (fields.includes('folderId')) body.folderId = profile.folderId || null;
    if (fields.includes('tags')) body.tags = profile.tags;
    if (fields.includes('color')) body.color = profile.color;
    if (fields.some((f) => ['fingerprint', 'proxy', 'notes', 'startUrls', 'advanced', 'purpose', 'bookmarks', 'adblock'].includes(f))) body.secret = await this.sealSecret(wsId, profile);
    if (!Object.keys(body).length) return null;
    return this.client.patch(`/v1/workspaces/${wsId}/profiles/${profile.id}`, body);
  }

  trashRemote(wsId, id) {
    return this.client.del(`/v1/workspaces/${wsId}/profiles/${id}`);
  }
  restoreRemote(wsId, id) {
    return this.client.post(`/v1/workspaces/${wsId}/profiles/${id}/restore`);
  }
  purgeRemote(wsId, id) {
    return this.client.del(`/v1/workspaces/${wsId}/profiles/${id}?permanent=1`);
  }
  forceUnlock(wsId, id) {
    return this.client.del(`/v1/workspaces/${wsId}/profiles/${id}/lock?force=1`);
  }

  // ---------- abrir y cerrar ----------

  /** Antes de abrir: toma el bloqueo, baja la versión más nueva y empieza a renovar el bloqueo. */
  async beforeStart(profile, onLost) {
    const { workspaceId } = profile.cloud;
    const { deviceId, deviceName } = this.state;
    await this.client.post(`/v1/workspaces/${workspaceId}/profiles/${profile.id}/lock`, { deviceId, deviceName });
    try {
      const keys = await this.keysFor(workspaceId);
      const r = await downloadProfile({ client: this.client, workspaceId, profileId: profile.id, dir: profileDataDir(profile.id), keysets: keys.map });
      const timer = setInterval(async () => {
        try {
          await this.client.post(`/v1/workspaces/${workspaceId}/profiles/${profile.id}/lock/renew`, { deviceId });
        } catch (e) {
          if (e.status === 409) {
            clearInterval(timer);
            onLost?.(e);
          }
          // Sin conexión: se reintenta en la siguiente vuelta.
        }
      }, RENEW_MS);
      timer.unref?.();
      this.renewTimers.set(profile.id, timer);
      return r;
    } catch (e) {
      await this.#release(workspaceId, profile.id);
      throw e;
    }
  }

  /** Después de cerrar: sube los cambios cifrados y libera el bloqueo. */
  async afterStop(profile) {
    const { workspaceId } = profile.cloud;
    clearInterval(this.renewTimers.get(profile.id));
    this.renewTimers.delete(profile.id);
    try {
      const keys = await this.keysFor(workspaceId);
      const dir = profileDataDir(profile.id);
      const base = JSON.parse(fs.existsSync(path.join(dir, '.melcamu-sync.json')) ? fs.readFileSync(path.join(dir, '.melcamu-sync.json'), 'utf8') : '{"version":0}');
      return await uploadProfile({
        client: this.client,
        workspaceId,
        profileId: profile.id,
        dir,
        keyset: keys.current,
        baseVersion: base.version || 0,
        deviceId: this.state.deviceId,
      });
    } finally {
      await this.#release(workspaceId, profile.id);
    }
  }

  async #release(workspaceId, profileId) {
    try {
      await this.client.del(`/v1/workspaces/${workspaceId}/profiles/${profileId}/lock?deviceId=${this.state.deviceId}`);
    } catch {
      /* si no hay conexión, el bloqueo vence solo en 60 s */
    }
  }

  activity(wsId, query = {}) {
    const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v)).toString();
    return this.client.get(`/v1/workspaces/${wsId}/activity${qs ? `?${qs}` : ''}`);
  }
}
