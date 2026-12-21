import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startServer } from '../src/index.js';
import { totpCode } from '../src/totp.js';
import { CloudClient } from '../../agent/src/cloud/client.js';
import * as C from '../../agent/src/cloud/crypto.js';
import { uploadProfile, downloadProfile, readState } from '../../agent/src/cloud/sync.js';

// KDF liviano solo para que las pruebas sean rápidas.
const FAST_KDF = { alg: 'scrypt', N: 1024, r: 8, p: 1 };
let server;
let serverDir;
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

before(async () => {
  serverDir = tmp('mc-srv-');
  server = await startServer({ dataDir: serverDir, databaseUrl: 'memory://', port: 0, lockTtlSeconds: 2 });
});
after(async () => server?.close());

async function account(email, password = 'contraseña-segura-123') {
  const c = new CloudClient(server.url);
  const salt = C.newSalt();
  const { authHash, encKey } = await C.deriveAccountKeys(password, salt, FAST_KDF);
  const keys = C.generateUserKeys(encKey);
  const r = await c.post('/v1/auth/register', { email, authHash, kdfSalt: salt, kdfParams: FAST_KDF, ...keys, deviceName: 'PC' });
  c.token = r.token;
  return { c, user: r.user, privateKey: C.decryptPrivateKey(encKey, r.user.encryptedPrivateKey), password };
}

/** Activa la 2FA de la cuenta (como haría la app de autenticación del teléfono). */
async function enable2fa(acc) {
  const { secret, uri } = await acc.c.post('/v1/auth/2fa/setup');
  assert.match(uri, /^otpauth:\/\/totp\//);
  const r = await acc.c.post('/v1/auth/2fa/enable', { code: totpCode(secret) });
  assert.equal(r.recoveryCodes.length, 10);
  return { secret, recoveryCodes: r.recoveryCodes };
}

async function keysetsFor(acc, wsId) {
  const ws = (await acc.c.get('/v1/workspaces')).find((w) => w.id === wsId);
  const map = new Map();
  for (const k of ws.keys) map.set(k.version, C.workspaceKeyset(C.unwrapKey(acc.privateKey, acc.user.publicKey, k.wrapped), k.version));
  return { map, current: map.get(ws.keyVersion), ws };
}

const expectStatus = async (p, status) => {
  try {
    await p;
  } catch (e) {
    assert.equal(e.status, status, e.message);
    return e;
  }
  assert.fail(`se esperaba ${status}`);
};

test('flujo completo: cuentas, equipo, permisos, bloqueo y sincronización cifrada', async () => {
  const ana = await account('ana@example.com');
  const beto = await account('beto@example.com');

  // Inicio de sesión: la contraseña nunca viaja; prelogin no revela si la cuenta existe.
  const pre = await new CloudClient(server.url).post('/v1/auth/prelogin', { email: 'ANA@example.com' });
  const fake1 = await new CloudClient(server.url).post('/v1/auth/prelogin', { email: 'nadie@example.com' });
  const fake2 = await new CloudClient(server.url).post('/v1/auth/prelogin', { email: 'nadie@example.com' });
  assert.equal(fake1.kdfSalt, fake2.kdfSalt);
  const ok = await C.deriveAccountKeys(ana.password, pre.kdfSalt, pre.kdfParams);
  const login = await new CloudClient(server.url).post('/v1/auth/login', { email: 'ana@example.com', authHash: ok.authHash });
  assert.ok(login.token);
  const bad = await C.deriveAccountKeys('otra-contraseña-mala', pre.kdfSalt, pre.kdfParams);
  await expectStatus(new CloudClient(server.url).post('/v1/auth/login', { email: 'ana@example.com', authHash: bad.authHash }), 401);
  await expectStatus(new CloudClient(server.url).get('/v1/me'), 401);

  // Espacio con clave envuelta para Ana; Beto se agrega con la clave envuelta para él.
  const wsKey = C.newWorkspaceKey();
  const ws = await ana.c.post('/v1/workspaces', { name: 'Agencia', wrappedKey: C.wrapKey(ana.user.publicKey, wsKey) });
  const look = await ana.c.get('/v1/users/lookup?email=beto@example.com');
  // Los dueños necesitan 2FA para gestionar el equipo.
  const needs = await expectStatus(
    ana.c.post(`/v1/workspaces/${ws.id}/members`, { userId: look.id, wrappedKeys: [{ version: 1, wrapped: C.wrapKey(look.publicKey, wsKey) }] }),
    403,
  );
  assert.equal(needs.data.code, 'OWNER_NEEDS_2FA');
  await enable2fa(ana);
  await ana.c.post(`/v1/workspaces/${ws.id}/members`, { userId: look.id, wrappedKeys: [{ version: 1, wrapped: C.wrapKey(look.publicKey, wsKey) }] });
  await expectStatus(beto.c.post(`/v1/workspaces/${ws.id}/folders`, { name: 'x' }), 403);
  const kb = await keysetsFor(beto, ws.id);
  assert.deepEqual(kb.current.meta, C.workspaceKeyset(wsKey, 1).meta);

  // Carpetas: Beto solo ve «Cliente A».
  const fa = await ana.c.post(`/v1/workspaces/${ws.id}/folders`, { name: 'Cliente A' });
  const fb = await ana.c.post(`/v1/workspaces/${ws.id}/folders`, { name: 'Cliente B' });
  await ana.c.put(`/v1/workspaces/${ws.id}/folders/${fa.id}/access`, { userIds: [beto.user.id] });
  const ka = (await keysetsFor(ana, ws.id)).current;
  const secret = C.sealJson(ka.meta, { notes: 'clave de recuperación 1234' });
  const pA = await ana.c.post(`/v1/workspaces/${ws.id}/profiles`, { name: 'Cuenta A1', folderId: fa.id, secret });
  const pB = await ana.c.post(`/v1/workspaces/${ws.id}/profiles`, { name: 'Cuenta B1', folderId: fb.id, secret });
  const visible = await beto.c.get(`/v1/workspaces/${ws.id}/profiles`);
  assert.deepEqual(visible.map((p) => p.name), ['Cuenta A1']);
  await expectStatus(beto.c.post(`/v1/workspaces/${ws.id}/profiles/${pB.id}/lock`, { deviceId: 'beto-pc-0001' }), 404);
  assert.equal(C.openJson(kb.current.meta, visible[0].secret).notes, 'clave de recuperación 1234');
  await expectStatus(ana.c.post(`/v1/workspaces/${ws.id}/profiles`, { name: 'x', secret: { plano: true } }), 400);

  // Bloqueo: Ana abre; Beto no puede; al vencer (2 s en la prueba) sí puede.
  await ana.c.post(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock`, { deviceId: 'ana-pc-0001', deviceName: 'PC de Ana' });
  const busy = await expectStatus(beto.c.post(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock`, { deviceId: 'beto-pc-0001' }), 409);
  assert.match(busy.message, /ana@example.com/);
  const listed = await beto.c.get(`/v1/workspaces/${ws.id}/profiles`);
  assert.equal(listed[0].lock.email, 'ana@example.com');

  // Ana sube su carpeta de datos.
  const dirA = tmp('mc-a-');
  fs.mkdirSync(path.join(dirA, 'storage/default'), { recursive: true });
  fs.mkdirSync(path.join(dirA, 'cache2'), { recursive: true });
  const big = crypto.randomBytes(2.5 * 1024 * 1024);
  fs.writeFileSync(path.join(dirA, 'cookies.sqlite'), big);
  fs.writeFileSync(path.join(dirA, 'storage/default/ls.txt'), 'sesion=abc');
  fs.writeFileSync(path.join(dirA, 'cache2/basura'), 'no se sube');
  fs.writeFileSync(path.join(dirA, 'parent.lock'), 'x');
  const up1 = await uploadProfile({ client: ana.c, workspaceId: ws.id, profileId: pA.id, dir: dirA, keyset: ka, baseVersion: 0, deviceId: 'ana-pc-0001' });
  assert.equal(up1.version, 1);
  assert.equal(up1.uploadedChunks, 4); // 3 de cookies.sqlite + 1 de ls.txt

  // Cambia solo el último MB: solo se sube ese bloque.
  big[big.length - 10] ^= 0xff;
  fs.writeFileSync(path.join(dirA, 'cookies.sqlite'), big);
  const up2 = await uploadProfile({ client: ana.c, workspaceId: ws.id, profileId: pA.id, dir: dirA, keyset: ka, baseVersion: 1, deviceId: 'ana-pc-0001' });
  assert.deepEqual([up2.version, up2.uploadedChunks], [2, 1]);

  // Subir partiendo de una versión vieja se rechaza (no se pisan datos).
  await expectStatus(
    uploadProfile({ client: ana.c, workspaceId: ws.id, profileId: pA.id, dir: dirA, keyset: ka, baseVersion: 1, deviceId: 'ana-pc-0001' }),
    409,
  );
  await ana.c.del(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock?deviceId=ana-pc-0001`);

  // Beto toma el bloqueo y baja exactamente lo mismo, sin caché ni archivos de bloqueo.
  await beto.c.post(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock`, { deviceId: 'beto-pc-0001' });
  const dirB = tmp('mc-b-');
  fs.writeFileSync(path.join(dirB, 'viejo.txt'), 'se borra');
  const down = await downloadProfile({ client: beto.c, workspaceId: ws.id, profileId: pA.id, dir: dirB, keysets: kb.map });
  assert.equal(down.version, 2);
  assert.deepEqual(fs.readFileSync(path.join(dirB, 'cookies.sqlite')), big);
  assert.equal(fs.readFileSync(path.join(dirB, 'storage/default/ls.txt'), 'utf8'), 'sesion=abc');
  assert.equal(fs.existsSync(path.join(dirB, 'cache2')), false);
  assert.equal(fs.existsSync(path.join(dirB, 'viejo.txt')), false);
  assert.equal(readState(dirB).version, 2);
  const again = await downloadProfile({ client: beto.c, workspaceId: ws.id, profileId: pA.id, dir: dirB, keysets: kb.map });
  assert.equal(again.changed, false);

  // El servidor guarda bloques ilegibles: no aparece el contenido en disco.
  const blobs = fs.readdirSync(path.join(serverDir, 'chunks'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  assert.ok(blobs.length >= 5);
  for (const b of blobs) assert.ok(!fs.readFileSync(path.join(b.parentPath, b.name)).includes('sesion=abc'));

  // Renovación y vencimiento del bloqueo.
  await beto.c.post(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock/renew`, { deviceId: 'beto-pc-0001' });
  await expectStatus(ana.c.post(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock`, { deviceId: 'ana-pc-0001' }), 409);
  await new Promise((r) => setTimeout(r, 2200));
  await ana.c.post(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock`, { deviceId: 'ana-pc-0001' });
  await expectStatus(beto.c.post(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock/renew`, { deviceId: 'beto-pc-0001' }), 409);
  await ana.c.del(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock?deviceId=ana-pc-0001`);

  // Quitar a Beto y rotar la clave: pierde el acceso y la clave nueva no la tiene.
  const removed = await ana.c.del(`/v1/workspaces/${ws.id}/members/${beto.user.id}`);
  assert.equal(removed.rotateKey, true);
  const wsKey2 = C.newWorkspaceKey();
  await ana.c.post(`/v1/workspaces/${ws.id}/keys`, { version: 2, wrapped: [{ userId: ana.user.id, wrapped: C.wrapKey(ana.user.publicKey, wsKey2) }] });
  await expectStatus(beto.c.get(`/v1/workspaces/${ws.id}/profiles`), 404);
  const ka2 = await keysetsFor(ana, ws.id);
  assert.equal(ka2.current.version, 2);
  assert.ok(ka2.map.has(1)); // Ana conserva la versión 1 para leer datos viejos.
  await ana.c.post(`/v1/workspaces/${ws.id}/profiles/${pA.id}/lock`, { deviceId: 'ana-pc-0001' });
  const skipped = await uploadProfile({ client: ana.c, workspaceId: ws.id, profileId: pA.id, dir: dirA, keyset: ka, baseVersion: 2, deviceId: 'ana-pc-0001' });
  assert.equal(skipped.skipped, true); // sin cambios no se crea versión
  fs.writeFileSync(path.join(dirA, 'storage/default/ls.txt'), 'sesion=def');
  await expectStatus(
    uploadProfile({ client: ana.c, workspaceId: ws.id, profileId: pA.id, dir: dirA, keyset: ka, baseVersion: 2, deviceId: 'ana-pc-0001' }),
    409,
  ); // con la clave vieja se rechaza
  const up3 = await uploadProfile({ client: ana.c, workspaceId: ws.id, profileId: pA.id, dir: dirA, keyset: ka2.current, baseVersion: 2, deviceId: 'ana-pc-0001' });
  assert.equal(up3.version, 3);

  // El espacio no puede quedarse sin dueño.
  await expectStatus(ana.c.del(`/v1/workspaces/${ws.id}/members/${ana.user.id}`), 409);

  // Historial.
  const act = await ana.c.get(`/v1/workspaces/${ws.id}/activity`);
  for (const a of ['profile.open', 'profile.sync', 'member.add', 'member.remove', 'workspace.rotateKey']) {
    assert.ok(act.some((x) => x.action === a), a);
  }
});

test('el cifrado rechaza datos alterados y claves equivocadas', async () => {
  const k = C.workspaceKeyset(C.newWorkspaceKey(), 1);
  const other = C.workspaceKeyset(C.newWorkspaceKey(), 1);
  const data = Buffer.from('cookies');
  const id = C.chunkId(k, data);
  const blob = await C.encryptChunk(k, id, data);
  assert.deepEqual(await C.decryptChunk(k, id, blob), data);
  await assert.rejects(C.decryptChunk(other, id, blob));
  blob[20] ^= 1;
  await assert.rejects(C.decryptChunk(k, id, blob));
  assert.notEqual(C.chunkId(k, data), C.chunkId(other, data));
  assert.throws(() => C.openJson(other.meta, C.sealJson(k.meta, { a: 1 })));
});

test('inicio de sesión con verificación en dos pasos y códigos de recuperación', async () => {
  const eva = await account('eva@example.com');
  const { secret, recoveryCodes } = await enable2fa(eva);
  const me = await eva.c.get('/v1/me');
  assert.equal(me.twoFactorEnabled, true);
  const pre = await new CloudClient(server.url).post('/v1/auth/prelogin', { email: 'eva@example.com' });
  const { authHash } = await C.deriveAccountKeys(eva.password, pre.kdfSalt, pre.kdfParams);
  const login = (totp) => new CloudClient(server.url).post('/v1/auth/login', { email: 'eva@example.com', authHash, totp });

  const need = await expectStatus(login(), 401);
  assert.equal(need.data.code, 'TWO_FACTOR_REQUIRED');
  const bad = await expectStatus(login('000000'), 401);
  assert.equal(bad.data.code, 'TWO_FACTOR_INVALID');
  // El código de la ventana actual ya se usó al activar: se prueba con el de la siguiente.
  const next = totpCode(secret, Date.now() + 30_000);
  assert.ok((await login(next)).token);
  await expectStatus(login(next), 401); // el mismo código no sirve dos veces
  assert.ok((await login(recoveryCodes[0])).token);
  await expectStatus(login(recoveryCodes[0]), 401); // ni el mismo código de recuperación
  assert.equal((await eva.c.get('/v1/me')).recoveryCodesLeft, 9);

  await expectStatus(eva.c.post('/v1/auth/2fa/disable', { code: '123456' }), 400);
  await eva.c.post('/v1/auth/2fa/disable', { code: recoveryCodes[1] });
  assert.ok((await login()).token);
});

test('falsificar X-Forwarded-For no evita el límite de intentos de inicio de sesión', async () => {
  const email = 'fuerza-bruta@example.com';
  const codes = [];
  for (let i = 0; i < 12; i++) {
    const r = await fetch(`${server.url}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.8.${i}` },
      body: JSON.stringify({ email, authHash: 'x'.repeat(40) }),
    });
    codes.push(r.status);
  }
  assert.deepEqual(codes.slice(0, 10), Array(10).fill(401));
  assert.equal(codes[10], 429);
});

test('las respuestas llevan cabeceras de seguridad', async () => {
  const r = await fetch(`${server.url}/v1/me`);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
});
