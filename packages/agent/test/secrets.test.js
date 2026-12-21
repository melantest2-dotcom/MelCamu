import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Store } from '../src/store.js';
import { sealString, openString, isSealed } from '../src/secrets.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'melcamu-secrets-'));
const keys = (primary, ...fallbacks) => ({ primary, fallbacks });
const seed = (store) =>
  store.mutate((d) => {
    d.proxies.push({ id: 'p1', host: 'h', password: 'clave-proxy-secreta' });
    d.profiles.push({ id: 'a', proxyInline: { host: 'h', password: 'clave-inline-secreta' } });
    d.cloud = { serverUrl: 'https://x', token: 'token-de-sesion-secreto' };
  });

test('sealString/openString: ida y vuelta, y rechaza claves o datos alterados', () => {
  const k = crypto.randomBytes(32);
  const s = sealString(k, 'hola');
  assert.ok(isSealed(s));
  assert.equal(openString(k, s), 'hola');
  assert.throws(() => openString(crypto.randomBytes(32), s));
  assert.throws(() => openString(k, s.slice(0, -4) + 'AAAA'));
});

test('las credenciales no quedan en texto plano en db.json y se leen de vuelta', async () => {
  const file = path.join(tmp(), 'db.json');
  const k = crypto.randomBytes(32);
  await seed(new Store(file, { keys: keys(k) }));
  const disk = fs.readFileSync(file, 'utf8');
  for (const secret of ['clave-proxy-secreta', 'clave-inline-secreta', 'token-de-sesion-secreto']) assert.ok(!disk.includes(secret), secret);
  const back = new Store(file, { keys: keys(k) });
  assert.equal(back.data.proxies[0].password, 'clave-proxy-secreta');
  assert.equal(back.data.profiles[0].proxyInline.password, 'clave-inline-secreta');
  assert.equal(back.data.cloud.token, 'token-de-sesion-secreto');
});

test('un db.json antiguo en texto plano se migra a cifrado al abrirlo', async () => {
  const file = path.join(tmp(), 'db.json');
  await seed(new Store(file)); // sin claves: texto plano, como en versiones anteriores
  assert.ok(fs.readFileSync(file, 'utf8').includes('clave-proxy-secreta'));
  const k = crypto.randomBytes(32);
  const s = new Store(file, { keys: keys(k) });
  assert.equal(s.data.proxies[0].password, 'clave-proxy-secreta');
  await s.queue;
  await new Promise((r) => setImmediate(r));
  await s.queue;
  const disk = fs.readFileSync(file, 'utf8');
  assert.ok(!disk.includes('clave-proxy-secreta') && !disk.includes('token-de-sesion-secreto'));
});

test('datos cifrados con la clave de respaldo se re-cifran con la principal', async () => {
  const file = path.join(tmp(), 'db.json');
  const old = crypto.randomBytes(32);
  const sys = crypto.randomBytes(32);
  await seed(new Store(file, { keys: keys(old) }));
  const s = new Store(file, { keys: keys(sys, old) });
  assert.equal(s.data.cloud.token, 'token-de-sesion-secreto');
  await new Promise((r) => setImmediate(r));
  await s.queue;
  const again = new Store(file, { keys: keys(sys) }); // ya sin la clave vieja
  assert.equal(again.data.cloud.token, 'token-de-sesion-secreto');
});

test('con una clave equivocada no se pierde el dato cifrado ni se rompe el arranque', async () => {
  const file = path.join(tmp(), 'db.json');
  await seed(new Store(file, { keys: keys(crypto.randomBytes(32)) }));
  const before = fs.readFileSync(file, 'utf8');
  const s = new Store(file, { keys: keys(crypto.randomBytes(32)) });
  assert.ok(isSealed(s.data.proxies[0].password));
  await s.mutate(() => {});
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).proxies[0].password, JSON.parse(before).proxies[0].password);
});
