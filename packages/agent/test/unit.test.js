import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseProxy, parseProxyList, playwrightProxy } from '../src/proxy.js';
import { fromJson, fromNetscape, toNetscape } from '../src/cookies.js';
import { Store } from '../src/store.js';

test('parseProxy entiende los formatos comunes', () => {
  assert.deepEqual(parseProxy('1.2.3.4:8080'), { type: 'http', host: '1.2.3.4', port: 8080, username: '', password: '' });
  assert.deepEqual(parseProxy('1.2.3.4:8080:user:pa:ss'), { type: 'http', host: '1.2.3.4', port: 8080, username: 'user', password: 'pa:ss' });
  assert.deepEqual(parseProxy('socks5://u:p@host.net:1080'), { type: 'socks5', host: 'host.net', port: 1080, username: 'u', password: 'p' });
  assert.deepEqual(parseProxy('u%40x:p@host:3128', 'https'), { type: 'https', host: 'host', port: 3128, username: 'u@x', password: 'p' });
  assert.throws(() => parseProxy('ftp://h:1'));
  assert.throws(() => parseProxy('host:99999'));
});

test('parseProxyList separa válidos y errores', () => {
  const { proxies, errors } = parseProxyList('# comentario\n1.1.1.1:80\nmalo\n\n2.2.2.2:81:a:b');
  assert.equal(proxies.length, 2);
  assert.deepEqual(errors.map((e) => e.line), [3]);
  assert.deepEqual(playwrightProxy(proxies[1]), { server: 'http://2.2.2.2:81', username: 'a', password: 'b' });
});

test('cookies JSON de extensión y Netscape ida y vuelta', () => {
  const c = fromJson('[{"name":"a","value":"1","domain":".x.com","expirationDate":1999999999.5,"sameSite":"no_restriction","secure":true}]');
  assert.equal(c[0].expires, 1999999999);
  assert.equal(c[0].sameSite, 'None');
  const back = fromNetscape(toNetscape([{ ...c[0], httpOnly: true }]));
  assert.equal(back[0].httpOnly, true);
  assert.equal(back[0].domain, '.x.com');
  assert.equal(back[0].secure, true);
  assert.throws(() => fromJson('[{"name":"a"}]'));
});

test('Store guarda de forma atómica y vence la papelera a los 7 días', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-'));
  const file = path.join(dir, 'db.json');
  const s = new Store(file);
  const old = new Date(Date.now() - 8 * 864e5).toISOString();
  await s.mutate((d) => d.profiles.push({ id: 'a', name: 'A', tags: [], notes: '', deletedAt: old }, { id: 'b', name: 'B', tags: ['x'], notes: '' }));
  const reloaded = new Store(file);
  assert.equal(reloaded.data.profiles.length, 2);
  assert.deepEqual(reloaded.expiredTrash().map((p) => p.id), ['a']);
  assert.deepEqual(reloaded.listProfiles({ tag: 'x' }).map((p) => p.id), ['b']);
  assert.deepEqual(reloaded.listProfiles({ trash: true }).map((p) => p.id), ['a']);
});
