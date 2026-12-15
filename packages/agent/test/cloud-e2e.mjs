// Prueba de punta a punta de la nube con dos «computadoras» (dos agentes con datos separados)
// y un servidor. Usa navegadores reales sin ventana: node test/cloud-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { firefox } from 'playwright-core';
import crypto from 'node:crypto';
import { startServer } from '../../server/src/index.js';
import { totpCode } from '../../server/src/totp.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const step = (s) => console.log('✓', s);

const server = await startServer({ dataDir: tmp('mc-cloud-srv-'), databaseUrl: 'memory://', port: 0 });

/** Arranca un agente en un proceso aparte con su propia carpeta de datos. */
function startAgentProcess(name, port, { deviceKey } = {}) {
  return new Promise((resolve, reject) => {
    const dataDir = tmp(`mc-${name}-`);
    const child = spawn(process.execPath, [path.join(here, '../src/index.js')], {
      env: {
        ...process.env,
        MELCAMU_DATA_DIR: dataDir,
        MELCAMU_PORT: String(port),
        MELCAMU_API_KEY: `clave-${name}-123456`,
        ...(deviceKey ? { MELCAMU_KEY_FROM_STDIN: '1' } : {}),
      },
      stdio: [deviceKey ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    // Como la app de escritorio: la clave del equipo llega por la entrada estándar.
    if (deviceKey) child.stdin.write(JSON.stringify({ deviceKey: deviceKey.toString('base64') }) + '\n');
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/MELCAMU_READY (\{.*\})/);
      if (m) {
        const info = JSON.parse(m[1]);
        const api = async (method, url, body) => {
          const r = await fetch(`http://127.0.0.1:${info.port}${url}`, {
            method,
            headers: { 'x-api-key': info.apiKey, 'content-type': 'application/json' },
            body: body && JSON.stringify(body),
          });
          const data = await r.json().catch(() => ({}));
          if (!r.ok) throw Object.assign(new Error(`${name}: ${method} ${url} → ${r.status} ${data.error}`), { status: r.status });
          return data;
        };
        resolve({ child, api, dataDir });
      }
    });
    child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`));
    child.on('exit', (code) => reject(new Error(`${name} terminó (${code})`)));
  });
}

async function probe(api, id) {
  const { wsEndpoint } = await api('POST', `/profiles/${id}/start`, { headless: true });
  const browser = await firefox.connect(wsEndpoint);
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto('https://example.com');
  const fp = await page.evaluate(() => ({ ua: navigator.userAgent, cores: navigator.hardwareConcurrency, screen: `${screen.width}x${screen.height}` }));
  return { browser, ctx, fp };
}

async function waitStatus(api, id, status) {
  for (let i = 0; i < 120; i++) {
    const p = await api('GET', `/profiles/${id}`);
    if (p.status === status) return p;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`El perfil no llegó a ${status}`);
}

const A = await startAgentProcess('ana', 50381);
const B = await startAgentProcess('beto', 50382, { deviceKey: crypto.randomBytes(32) });
try {
  const pass = 'contraseña-larga-de-prueba';
  await A.api('POST', '/cloud/register', { serverUrl: server.url, email: 'ana@agencia.com', password: pass });
  await B.api('POST', '/cloud/register', { serverUrl: server.url, email: 'beto@agencia.com', password: pass });
  step('dos cuentas registradas (la contraseña no sale del equipo)');
  assert.equal((await B.api('GET', '/cloud/status')).keyProtection, 'system');
  assert.equal(fs.existsSync(path.join(B.dataDir, 'cloud-device.key')), false);
  assert.equal((await A.api('GET', '/cloud/status')).keyProtection, 'file');
  step('la clave de Beto llega por el canal privado (almacén del sistema) y no queda en disco');

  // Ana (dueña) activa la 2FA, cierra sesión y vuelve a entrar con código.
  const { secret } = await A.api('POST', '/cloud/2fa/setup');
  const { recoveryCodes } = await A.api('POST', '/cloud/2fa/enable', { code: totpCode(secret) });
  assert.equal(recoveryCodes.length, 10);
  await A.api('POST', '/cloud/logout');
  await assert.rejects(A.api('POST', '/cloud/login', { serverUrl: server.url, email: 'ana@agencia.com', password: pass }), (e) => e.status === 401);
  await A.api('POST', '/cloud/login', { serverUrl: server.url, email: 'ana@agencia.com', password: pass, totp: totpCode(secret, Date.now() + 30_000) });
  assert.equal((await A.api('GET', '/cloud/status')).twoFactorEnabled, true);
  step('Ana activó la verificación en dos pasos y volvió a entrar con su código');

  const ws = await A.api('POST', '/cloud/workspaces', { name: 'Agencia' });
  // Beto crea su propio espacio pero, sin 2FA, no puede gestionarlo.
  const wsB = await B.api('POST', '/cloud/workspaces', { name: 'De Beto' });
  await assert.rejects(B.api('POST', `/cloud/workspaces/${wsB.id}/folders`, { name: 'x' }), (e) => e.status === 403);
  step('un dueño sin 2FA no puede gestionar su espacio');
  const folder = await A.api('POST', `/cloud/workspaces/${ws.id}/folders`, { name: 'Cliente A' });
  const added = await A.api('POST', `/cloud/workspaces/${ws.id}/members`, { email: 'beto@agencia.com' });
  await A.api('PUT', `/cloud/workspaces/${ws.id}/folders/${folder.id}/access`, { userIds: [added.id] });
  step(`espacio, carpeta y miembro (huella de clave de Beto: ${added.keyFingerprint})`);

  const proxy = (await A.api('POST', '/proxies', { text: 'http://usuario:secreta@127.0.0.1:9' })).id;
  const prof = await A.api('POST', '/profiles', { name: 'Cuenta ads 1', workspaceId: ws.id, folderId: folder.id, notes: 'recuperación: 1234', tags: ['ads'] });
  assert.equal(prof.cloud.workspaceId, ws.id);
  step('perfil creado en la nube');

  // Ana abre, inicia sesión en un sitio (cookie) y cierra: se sube cifrado.
  const a1 = await probe(A.api, prof.id);
  await a1.ctx.addCookies([{ name: 'sesion_ana', value: 'A1', domain: 'example.com', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }]);
  await a1.browser.close();
  await A.api('POST', `/profiles/${prof.id}/stop`);
  const afterA = await waitStatus(A.api, prof.id, 'stopped');
  assert.equal(afterA.cloud.lastSyncError, null);
  assert.equal(afterA.cloud.syncedVersion, 1);
  step('Ana cerró el perfil y se subió la versión 1');

  // Beto lo trae y lo abre en «otra computadora»: misma huella, misma cookie.
  const listB = await B.api('POST', `/cloud/workspaces/${ws.id}/pull`);
  assert.deepEqual(listB.map((p) => p.name), ['Cuenta ads 1']);
  assert.equal(listB[0].notes, 'recuperación: 1234');
  const b1 = await probe(B.api, prof.id);
  assert.deepEqual(b1.fp, a1.fp);
  assert.equal((await b1.ctx.cookies()).find((c) => c.name === 'sesion_ana')?.value, 'A1');
  step(`Beto abrió el perfil con la misma huella (${b1.fp.screen}, ${b1.fp.cores} núcleos) y la sesión de Ana`);

  // Mientras Beto lo tiene abierto, Ana no puede abrirlo.
  await assert.rejects(A.api('POST', `/profiles/${prof.id}/start`, { headless: true }), (e) => e.status === 409 && /beto@agencia.com/.test(e.message));
  const seen = (await A.api('POST', `/cloud/workspaces/${ws.id}/pull`))[0];
  assert.equal(seen.cloud.lock.email, 'beto@agencia.com');
  step('bloqueado para Ana mientras Beto lo usa (muestra quién lo tiene)');

  await b1.ctx.addCookies([{ name: 'sesion_beto', value: 'B1', domain: 'example.com', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }]);
  await b1.browser.close();
  await B.api('POST', `/profiles/${prof.id}/stop`);
  assert.equal((await waitStatus(B.api, prof.id, 'stopped')).cloud.syncedVersion, 2);

  const a2 = await probe(A.api, prof.id);
  const names = (await a2.ctx.cookies()).map((c) => c.name).sort();
  assert.deepEqual(names.filter((n) => n.startsWith('sesion_')), ['sesion_ana', 'sesion_beto']);
  await a2.browser.close();
  await A.api('POST', `/profiles/${prof.id}/stop`);
  await waitStatus(A.api, prof.id, 'stopped');
  step('Ana vuelve a abrirlo y recibe los cambios de Beto');

  // Proxy: viaja cifrado dentro del perfil.
  await A.api('PATCH', `/profiles/${prof.id}`, { proxyId: proxy });
  const pb = (await B.api('POST', `/cloud/workspaces/${ws.id}/pull`))[0];
  assert.equal(pb.proxy.host, '127.0.0.1');
  assert.equal(pb.proxy.hasPassword, true);
  step('el proxy asignado por Ana llega a Beto (cifrado en la nube)');
  await assert.rejects(A.api('POST', `/profiles/${prof.id}/start`, { headless: true }), (e) => e.status === 502);
  assert.equal((await A.api('GET', `/profiles/${prof.id}`)).status, 'stopped');
  await A.api('PATCH', `/profiles/${prof.id}`, { proxyId: null });
  step('con un proxy caído el perfil no se abre y el bloqueo se libera');

  // Subir un perfil local a la nube.
  const local = await A.api('POST', '/profiles', { name: 'Local para subir' });
  const up = await A.api('POST', `/profiles/${local.id}/upload-to-cloud`, { workspaceId: ws.id, folderId: folder.id });
  assert.equal(up.cloud.workspaceId, ws.id);
  assert.equal((await B.api('POST', `/cloud/workspaces/${ws.id}/pull`)).length, 2);
  step('perfil local subido a la nube y visible para Beto');

  // Quitar a Beto: pierde acceso y se rota la clave.
  const rot = await A.api('DELETE', `/cloud/workspaces/${ws.id}/members/${added.id}`);
  assert.equal(rot.keyVersion, 2);
  await assert.rejects(B.api('POST', `/cloud/workspaces/${ws.id}/pull`), (e) => e.status === 404);
  const a3 = await probe(A.api, prof.id);
  await a3.browser.close();
  await A.api('POST', `/profiles/${prof.id}/stop`);
  await waitStatus(A.api, prof.id, 'stopped');
  step('Beto quitado: sin acceso, clave rotada y Ana sigue trabajando con la clave nueva');

  const act = await A.api('GET', `/cloud/workspaces/${ws.id}/activity`);
  assert.ok(act.filter((a) => a.action === 'profile.open').length >= 3);
  step(`historial del equipo: ${act.length} eventos`);
  console.log('\nTODO OK');
} finally {
  A.child.kill();
  B.child.kill();
  await server.close();
}
