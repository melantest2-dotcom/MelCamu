import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { writeIdentityAddon, writeIdentityChrome } from './identity.js';
import { extensionDir } from './extensions.js';
import { applyAdvanced } from './advanced.js';
import { HOST_OS, profileFonts } from './fonts.js';
import { primaryLanguage } from './locale.js';
import { readCamouConfig } from './fingerprint.js';
import { ensureNormalBrowserUi, ensureWindowScript, NORMAL_UI_PREFS, WINDOW_KEYS, rewriteCamouConfig, windowLimit } from './browser.js';
import { firefox } from 'playwright-core';
import { launchOptions } from 'camoufox-js';
import { profileDataDir } from './paths.js';
import { profileAdblock, profileBookmarks } from './presets.js';
import { playwrightProxy } from './proxy.js';

/**
 * Abre y cierra perfiles. Cada perfil corre en su propio proceso de Camoufox con su propia
 * carpeta de datos, y se expone como servidor de Playwright compartido: la app y los scripts
 * del usuario se conectan a la MISMA ventana con `firefox.connect(wsEndpoint)`.
 *
 * Usa las opciones privadas `_userDataDir` y `_sharedBrowser` de playwright-core; por eso la
 * versión de playwright-core está fijada en package.json.
 */
export class Launcher extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    /** @type {Map<string, {server, client, wsEndpoint, startedAt, headless}>} */
    this.running = new Map();
    /** @type {Map<string, Promise>} */
    this.starting = new Map();
    /** Perfiles de la nube que están subiendo sus datos tras cerrarse. */
    this.syncing = new Set();
    /** Ganchos de la nube: { beforeStart(profile, onLost), afterStop(profile) }. */
    this.hooks = null;
  }

  isRunning(id) {
    return this.running.has(id);
  }

  status(id) {
    if (this.starting.has(id)) return 'starting';
    if (this.syncing.has(id)) return 'syncing';
    return this.running.has(id) ? 'running' : 'stopped';
  }

  info(id) {
    const r = this.running.get(id);
    return r ? { id, wsEndpoint: r.wsEndpoint, startedAt: r.startedAt, headless: r.headless } : null;
  }

  list() {
    return [...this.running.keys()].map((id) => this.info(id));
  }

  async start(id, { headless = false } = {}) {
    if (this.running.has(id)) return this.info(id);
    if (this.starting.has(id)) return this.starting.get(id);
    if (this.syncing.has(id)) throw httpError(409, 'El perfil todavía está subiendo sus datos a la nube');
    const p = this.#start(id, { headless }).finally(() => this.starting.delete(id));
    this.starting.set(id, p);
    this.emit('change', id);
    return p;
  }

  async #start(id, { headless }) {
    const profile = this.store.profile(id);
    if (!profile) throw httpError(404, 'Perfil no encontrado');
    if (profile.deletedAt) throw httpError(409, 'El perfil está en la papelera');
    const proxy = profile.proxyInline || (profile.proxyId ? this.store.proxy(profile.proxyId) : null);
    if (!profile.proxyInline && profile.proxyId && !proxy) throw httpError(409, 'El proxy asignado ya no existe');
    const cloud = Boolean(profile.cloud && this.hooks);
    // Perfil de la nube: bloqueo + descarga de la versión más nueva antes de abrir.
    if (cloud) await this.hooks.beforeStart(profile, () => this.emit('lockLost', id));
    try {
      return await this.#launch(id, profile, proxy, headless);
    } catch (e) {
      if (cloud) await this.hooks.afterStop(profile).catch(() => {});
      throw e;
    }
  }

  async #launch(id, profile, proxy, headless) {
    const fp = profile.fingerprint;
    const adblock = profileAdblock(profile);
    const hasBookmarks = profileBookmarks(profile).length > 0;
    // Complementos: identidad de la ventana (título y color) + extensiones del perfil.
    const addons = [writeIdentityAddon(profile, { maxSize: windowLimit(fp.config) })];
    for (const ext of this.store.extensionsFor(profile)) {
      const dir = extensionDir(ext.id);
      if (fs.existsSync(path.join(dir, 'manifest.json'))) addons.push(dir);
    }
    let opts;
    try {
      opts = await launchOptions({
        config: structuredClone(fp.config),
        os: fp.os,
        addons,
        firefox_user_prefs: { ...fp.prefs, ...NORMAL_UI_PREFS, ...toolbarPrefs(hasBookmarks) },
        // uBlock Origin viene con Camoufox; en perfiles de anuncios (Facebook, TikTok...) rompe los
        // administradores de anuncios y las pruebas del Píxel, así que se puede quitar por perfil.
        exclude_addons: adblock ? [] : ['UBO'],
        proxy: proxy ? playwrightProxy(proxy) : undefined,
        geoip: true, // zona horaria, idioma, geolocalización y WebRTC siguen a la IP de salida
        headless,
        env: { ...process.env },
        i_know_what_im_doing: true,
      });
    } catch (e) {
      if (proxy) throw httpError(502, `El proxy no responde: ${e.message}`);
      throw e;
    }

    // Ventana como un Firefox normal: tamaño real (sin franjas) y sin el puntero rojo de depuración.
    ensureNormalBrowserUi(opts.executablePath);
    ensureWindowScript(opts.executablePath); // nombre del perfil y botón «+» (ver browser.js)
    // Idioma fijo según el país de la IP (Camoufox lo sortea en cada apertura y a veces sale quechua).
    const region = readCamouConfig(opts.env)['locale:region'];
    const autoLanguage = (profile.advanced?.language?.mode || 'auto') === 'auto' && region ? await primaryLanguage(region) : null;
    rewriteCamouConfig(opts.env, (config) => {
      if (autoLanguage) {
        config['locale:language'] = autoLanguage;
        delete config['locale:script'];
      }
      for (const k of Object.keys(config)) if (WINDOW_KEYS.test(k)) delete config[k];
      config.showcursor = false;
      config.disableTheming = false; // deja ver el color del perfil en el marco de la ventana
      // Ajustes avanzados del perfil (modos real / automático / manual).
      // Fuentes: en el mismo sistema que el equipo se muestran las reales (ocultar muchas se detecta),
      // menos unas pocas poco comunes distintas en cada perfil.
      if ((profile.advanced?.fonts?.mode || 'auto') === 'auto' && fp.os === HOST_OS) {
        const fonts = profileFonts(profile.id, Array.isArray(config.fonts) ? config.fonts : []);
        if (fonts) config.fonts = fonts;
        else delete config.fonts;
      }
      opts.firefoxUserPrefs = opts.firefoxUserPrefs || {};
      return applyAdvanced(config, opts.firefoxUserPrefs, profile.advanced).config;
    });

    const userDataDir = profileDataDir(id);
    fs.mkdirSync(userDataDir, { recursive: true });
    writeIdentityChrome(profile, userDataDir); // nombre del perfil y botón «+» en la barra de pestañas
    const server = await firefox.launchServer({
      ...opts,
      host: '127.0.0.1',
      port: 0,
      noDefaultViewport: true,
      _userDataDir: userDataDir,
      _sharedBrowser: true,
    });
    const wsEndpoint = server.wsEndpoint();

    // Cliente propio del agente: abre las páginas de inicio y detecta cuándo se cierra la ventana.
    const client = await firefox.connect(wsEndpoint);
    const ctx = client.contexts()[0];
    const entry = { server, client, wsEndpoint, startedAt: new Date().toISOString(), headless };
    this.running.set(id, entry);

    const onGone = () => this.#cleanup(id, entry);
    server.on('close', onGone);
    ctx.on('page', (page) => page.on('close', () => ctx.pages().length === 0 && this.stop(id)));
    for (const page of ctx.pages()) page.on('close', () => ctx.pages().length === 0 && this.stop(id));

    const urls = (profile.startUrls || []).filter(Boolean);
    if (urls.length && !headless) {
      const pages = ctx.pages();
      for (const [i, url] of urls.entries()) {
        const page = i === 0 && pages[0] && pages[0].url() === 'about:blank' ? pages[0] : await ctx.newPage();
        page.goto(url).catch(() => {});
      }
    }

    await this.store.mutate((d) => {
      const p = d.profiles.find((x) => x.id === id);
      if (p) p.lastOpenedAt = entry.startedAt;
    });
    await this.store.log('profile.start', { profileId: id }, { headless, proxyId: profile.proxyId || null });
    this.emit('change', id);
    return this.info(id);
  }

  async stop(id) {
    const entry = this.running.get(id);
    if (!entry) return false;
    try {
      await entry.client.close().catch(() => {});
      await entry.server.close();
    } finally {
      await this.#cleanup(id, entry);
    }
    return true;
  }

  async #cleanup(id, entry) {
    if (this.running.get(id) !== entry) return;
    this.running.delete(id);
    await this.store.log('profile.stop', { profileId: id });
    const profile = this.store.profile(id);
    if (profile?.cloud && this.hooks) {
      // Sube los cambios cifrados y libera el bloqueo.
      this.syncing.add(id);
      this.emit('change', id);
      let result = null;
      let error = null;
      try {
        result = await this.hooks.afterStop(profile);
      } catch (e) {
        error = e.message;
      } finally {
        this.syncing.delete(id);
      }
      await this.store.mutate((d) => {
        const p = d.profiles.find((x) => x.id === id);
        if (!p?.cloud) return;
        p.cloud.lastSyncAt = new Date().toISOString();
        p.cloud.lastSyncError = error;
        if (result?.version) p.cloud.syncedVersion = result.version;
      });
      await this.store.log(error ? 'profile.sync.error' : 'profile.sync', { profileId: id }, error ? { error } : { version: result?.version, uploaded: result?.uploadedChunks });
    }
    this.emit('change', id);
  }

  async stopAll() {
    await Promise.all([...this.running.keys()].map((id) => this.stop(id)));
  }

  /**
   * Ejecuta `fn(context)` con el perfil abierto. Si estaba cerrado, lo abre sin ventana
   * y lo vuelve a cerrar al terminar (para importar o exportar cookies).
   */
  async withContext(id, fn) {
    const wasRunning = this.running.has(id);
    if (!wasRunning) await this.start(id, { headless: true });
    const browser = await firefox.connect(this.running.get(id).wsEndpoint);
    try {
      return await fn(browser.contexts()[0]);
    } finally {
      await browser.close().catch(() => {});
      if (!wasRunning) await this.stop(id);
    }
  }
}

/** Con marcadores, su fila (debajo del buscador) se ve siempre; la coloca el código de ventana (browser.js). */
export function toolbarPrefs(hasBookmarks) {
  return { 'browser.toolbars.bookmarks.visibility': hasBookmarks ? 'always' : 'newtab' };
}

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
