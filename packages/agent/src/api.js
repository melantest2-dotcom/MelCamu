import http from 'node:http';
import crypto from 'node:crypto';
import { PRESETS } from './presets.js';
import { browserState, ensureBrowser } from './browser-install.js';
import { runDiagnostics } from './diagnostics.js';
import { setReportedWorkArea } from './browser.js';

const MAX_BODY = 20 * 1024 * 1024;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** La app de escritorio llama desde file:// (origen «null») o desde el servidor de desarrollo local; ninguna página web. */
const allowedOrigin = (origin) => {
  if (!origin) return true; // llamadas sin navegador (scripts, el proceso principal de Electron)
  if (origin === 'null') return true;
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
};

/**
 * API local en 127.0.0.1. Exige la clave del agente en `X-API-Key` o `Authorization: Bearer`.
 * Rechaza otros encabezados Host para evitar ataques de DNS rebinding desde páginas web.
 */
export function createApi(service, { apiKey }) {
  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp(
      '^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$',
    );
    routes.push({ method, re, keys, handler });
  };

  const s = service;
  route('GET', '/health', () => ({ ok: true, name: 'MelCamu7 agent', version: '0.1.0' }));

  // Perfiles
  route('GET', '/presets', () => PRESETS);
  route('GET', '/profiles', ({ query }) =>
    s.listProfiles({ trash: query.trash === '1', folderId: query.folderId, tag: query.tag, q: query.q, workspace: query.workspace }),
  );
  route('POST', '/profiles', ({ body }) => s.createProfile(body));
  route('POST', '/profiles/bulk', ({ body }) => s.bulkCreate(body));
  route('GET', '/profiles/:id', ({ params }) => s.view(s.getProfile(params.id)));
  route('PATCH', '/profiles/:id', ({ params, body }) => s.updateProfile(params.id, body));
  route('DELETE', '/profiles/:id', async ({ params, query }) => {
    if (query.permanent === '1') {
      await s.purgeProfile(params.id);
      return { deleted: true };
    }
    return s.trashProfile(params.id);
  });
  route('POST', '/profiles/:id/restore', ({ params }) => s.restoreProfile(params.id));
  route('POST', '/profiles/:id/clone', ({ params }) => s.cloneProfile(params.id));
  route('POST', '/profiles/:id/fingerprint', ({ params, body }) => s.regenerateFingerprint(params.id, body.os));
  route('POST', '/profiles/:id/start', ({ params, body }) => s.launcher.start(params.id, { headless: Boolean(body.headless) }));
  route('POST', '/profiles/:id/stop', async ({ params }) => ({ stopped: await s.launcher.stop(params.id) }));
  route('GET', '/profiles/:id/cookies', async ({ params, query }) => ({
    format: query.format === 'netscape' ? 'netscape' : 'json',
    data: await s.exportCookies(params.id, query.format),
  }));
  route('POST', '/profiles/:id/cookies', ({ params, body }) => s.importCookies(params.id, body));
  route('GET', '/running', () => s.launcher.list());
  route('GET', '/browser', () => browserState());
  route('POST', '/diagnostics', () => runDiagnostics());
  route('POST', '/screen', ({ body }) => setReportedWorkArea(body));
  route('POST', '/browser/install', () => (ensureBrowser().catch(() => {}), browserState()));
  route('GET', '/profiles/:id/fingerprint', ({ params }) => s.fingerprintDetails(params.id));
  route('GET', '/fingerprint/options', async ({ query }) => {
    const { gpuOptions } = await import('./fingerprint.js');
    const os = ['windows', 'macos', 'linux'].includes(query.os) ? query.os : 'windows';
    const { HOST_OS } = await import('./fonts.js');
    return { os, hostOs: HOST_OS, gpus: gpuOptions(os) };
  });

  // Carpetas
  route('GET', '/folders', () => s.store.data.folders);
  route('POST', '/folders', ({ body }) => s.createFolder(body));
  route('PATCH', '/folders/:id', ({ params, body }) => s.renameFolder(params.id, body));
  route('DELETE', '/folders/:id', async ({ params }) => (await s.deleteFolder(params.id), { deleted: true }));

  // Proxies
  route('GET', '/proxies', () => s.listProxies());
  route('POST', '/proxies', ({ body }) => s.createProxy(body));
  route('POST', '/proxies/import', ({ body }) => s.importProxies(body));
  route('POST', '/proxies/test', ({ body }) => s.testProxyText(body));
  route('PATCH', '/proxies/:id', ({ params, body }) => s.updateProxy(params.id, body));
  route('DELETE', '/proxies/:id', async ({ params }) => (await s.deleteProxy(params.id), { deleted: true }));
  route('POST', '/proxies/:id/check', ({ params }) => s.checkProxy(params.id));
  route('POST', '/proxies/:id/rotate', ({ params }) => s.rotateProxy(params.id));

  // Copia para llevar los perfiles a otro equipo
  route('GET', '/backup/info', () => s.backupInfo());
  route('POST', '/backup/export', ({ body }) => s.exportBackup(body));
  route('POST', '/backup/header', ({ body }) => s.backupHeader(body));
  route('POST', '/backup/import', ({ body }) => s.importBackup(body));

  // Extensiones (complementos de Firefox)
  route('GET', '/extensions', () => s.listExtensions());
  route('POST', '/extensions', ({ body }) => s.installExtension(body));
  route('GET', '/extensions/catalog', () => s.extensionCatalog());
  route('POST', '/extensions/from-url', ({ body }) => s.installExtensionFromUrl(body));
  route('PATCH', '/extensions/:id', ({ params, body }) => s.updateExtension(params.id, body));
  route('PUT', '/extensions/:id/profiles', ({ params, body }) => s.assignExtension(params.id, body));
  route('DELETE', '/extensions/:id', async ({ params }) => (await s.deleteExtension(params.id), { deleted: true }));

  // Nube
  const cloud = () => {
    if (!s.cloud) throw Object.assign(new Error('Nube no disponible'), { status: 501 });
    return s.cloud;
  };
  route('GET', '/cloud/status', () => cloud().status());
  route('POST', '/cloud/register', ({ body }) => cloud().register(body));
  route('POST', '/cloud/login', ({ body }) => cloud().login(body));
  route('POST', '/cloud/logout', async () => (await cloud().logout(), { ok: true }));
  route('POST', '/cloud/2fa/setup', () => cloud().twoFactorSetup());
  route('POST', '/cloud/2fa/enable', ({ body }) => cloud().twoFactorEnable(body.code));
  route('POST', '/cloud/2fa/disable', ({ body }) => cloud().twoFactorDisable(body.code));
  route('GET', '/cloud/workspaces', () => cloud().workspaces());
  route('POST', '/cloud/workspaces', ({ body }) => cloud().createWorkspace(String(body.name || '').trim() || 'Mi equipo'));
  route('GET', '/cloud/workspaces/:ws/members', ({ params }) => cloud().members(params.ws));
  route('POST', '/cloud/workspaces/:ws/members', ({ params, body }) => cloud().addMember(params.ws, body));
  route('PATCH', '/cloud/workspaces/:ws/members/:userId', ({ params, body }) => cloud().setRole(params.ws, params.userId, body.role));
  route('DELETE', '/cloud/workspaces/:ws/members/:userId', ({ params }) => cloud().removeMember(params.ws, params.userId));
  route('GET', '/cloud/workspaces/:ws/folders', ({ params }) => cloud().folders(params.ws));
  route('POST', '/cloud/workspaces/:ws/folders', ({ params, body }) => cloud().createFolder(params.ws, body.name));
  route('PATCH', '/cloud/workspaces/:ws/folders/:id', ({ params, body }) => cloud().renameFolder(params.ws, params.id, body.name));
  route('DELETE', '/cloud/workspaces/:ws/folders/:id', ({ params }) => cloud().deleteFolder(params.ws, params.id));
  route('PUT', '/cloud/workspaces/:ws/folders/:id/access', ({ params, body }) => cloud().setFolderAccess(params.ws, params.id, body.userIds || []));
  route('POST', '/cloud/workspaces/:ws/pull', ({ params }) => s.pullWorkspace(params.ws));
  route('GET', '/cloud/workspaces/:ws/trash', ({ params }) => s.cloudTrash(params.ws));
  route('POST', '/cloud/workspaces/:ws/profiles/:id/restore', ({ params }) => s.cloudRestore(params.ws, params.id));
  route('DELETE', '/cloud/workspaces/:ws/profiles/:id', ({ params }) => s.cloudPurge(params.ws, params.id));
  route('GET', '/cloud/workspaces/:ws/activity', ({ params, query }) => cloud().activity(params.ws, query));
  route('POST', '/profiles/:id/upload-to-cloud', ({ params, body }) => s.uploadToCloud(params.id, body));
  route('POST', '/profiles/:id/unlock', ({ params }) => s.forceUnlock(params.id));

  // Historial
  route('GET', '/activity', ({ query }) => s.activity(query));

  const keyBuf = Buffer.from(apiKey);
  const authorized = (req) => {
    const header = req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const got = Buffer.from(String(header));
    return got.length === keyBuf.length && crypto.timingSafeEqual(got, keyBuf);
  };

  return http.createServer(async (req, res) => {
    const send = (status, payload) => {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        ...(req.headers.origin ? { 'access-control-allow-origin': req.headers.origin, vary: 'Origin' } : {}),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'access-control-allow-headers': 'content-type, x-api-key, authorization',
        'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      });
      res.end(payload === undefined ? '' : JSON.stringify(payload));
    };
    try {
      const host = String(req.headers.host || '').replace(/:\d+$/, '');
      if (!LOCAL_HOSTS.has(host)) return send(403, { error: 'Host no permitido' });
      if (!allowedOrigin(req.headers.origin)) return send(403, { error: 'Origen no permitido' });
      if (req.method === 'OPTIONS') return send(204);
      if (!authorized(req)) return send(401, { error: 'Clave de API inválida' });

      const url = new URL(req.url, 'http://127.0.0.1');
      const match = routes
        .filter((r) => r.re.test(url.pathname))
        .find((r) => r.method === req.method);
      if (!match) return send(404, { error: 'Ruta no encontrada' });
      const m = url.pathname.match(match.re);
      const params = Object.fromEntries(match.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readJson(req) : {};
      const result = await match.handler({ params, query: Object.fromEntries(url.searchParams), body });
      send(200, result ?? { ok: true });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      // `code` permite a la interfaz reaccionar (p. ej. pedir el código de 2FA).
      const code = e.code && typeof e.code === 'string' && /^[A-Z0-9_]+$/.test(e.code) ? e.code : e.data?.code;
      send(status, { error: e.message, ...(code ? { code } : {}) });
    }
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}
