import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const A = tmp('melcamu-pcA-'); // equipo de origen
const B = tmp('melcamu-pcB-'); // equipo de destino
process.env.MELCAMU_DATA_DIR = A;
const { Store } = await import('../src/store.js');
const { Launcher } = await import('../src/launcher.js');
const { Service } = await import('../src/service.js');
const { profileDataDir } = await import('../src/paths.js');

const service = (dir) => {
  process.env.MELCAMU_DATA_DIR = dir;
  const store = new Store(path.join(dir, 'db.json'));
  return new Service(store, new Launcher(store));
};

const big = crypto.randomBytes(3 * 1024 * 1024); // datos de un sitio, para probar la lectura por partes
let file, p1, p2, ext;

test('exportar: perfiles tal cual (sin cachés), con proxy, carpeta y extensión', async () => {
  const s = service(A);
  const folder = await s.createFolder({ name: 'Clientes' });
  const proxy = await s.createProxy({ type: 'http', host: '203.0.113.9', port: 8080, username: 'u', password: 'clave-proxy' });
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 2, name: 'Cookie-Editor', version: '1', browser_specific_settings: { gecko: { id: 'cookie@test' } } })));
  ext = await s.installExtension({ fileName: 'c.xpi', dataBase64: zip.toBuffer().toString('base64') });
  p1 = await s.createProfile({ name: 'Ads Cliente A', os: 'windows', purpose: 'facebook', folderId: folder.id, proxyId: proxy.id, extensionIds: [ext.id], tags: 'Cliente A' });
  p2 = await s.createProfile({ name: 'Tienda', os: 'windows' });
  for (const p of [p1, p2]) {
    const dir = profileDataDir(p.id);
    fs.mkdirSync(path.join(dir, 'storage', 'default', 'https+++www.facebook.com'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'cache2', 'entries'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'cookies.sqlite'), `cookies de ${p.name}`);
    fs.writeFileSync(path.join(dir, 'storage', 'default', 'https+++www.facebook.com', 'idb.sqlite'), big);
    fs.writeFileSync(path.join(dir, 'cache2', 'entries', 'x'), 'caché');
  }
  const info = s.backupInfo();
  assert.equal(info.profiles.length, 2);
  assert.ok(info.profiles.every((p) => !p.running && p.bytes > big.length));
  file = path.join(A, 'mis-perfiles.melcamu');
  const r = await s.exportBackup({ file, password: 'una clave larga' });
  assert.equal(r.profiles, 2);
  const raw = fs.readFileSync(file);
  assert.ok(!raw.includes(Buffer.from('cookies de')), 'el contenido va cifrado');
  assert.ok(!raw.includes(Buffer.from('clave-proxy')), 'la clave del proxy va cifrada');
  assert.deepEqual(s.backupHeader({ file }).profiles, 2);
  await assert.rejects(s.exportBackup({ file, password: 'corta' }), /al menos 8/);
});

test('importar con contraseña incorrecta o archivo dañado: no toca nada', async () => {
  const s = service(B);
  await assert.rejects(s.importBackup({ file, password: 'otra clave larga' }), /Contraseña incorrecta o archivo dañado/);
  const bad = path.join(B, 'dañada.melcamu');
  const buf = fs.readFileSync(file);
  buf[buf.length - 40] ^= 0xff;
  fs.writeFileSync(bad, buf);
  await assert.rejects(s.importBackup({ file: bad, password: 'una clave larga' }), /Contraseña incorrecta o archivo dañado/);
  assert.equal(s.store.data.profiles.length, 0);
  assert.equal(fs.readdirSync(path.join(B, 'runtime')).filter((x) => x.startsWith('import-')).length, 0);
});

test('importar en otro equipo: mismos perfiles, sesiones y datos; sin cachés', async () => {
  const s = service(B);
  const r = await s.importBackup({ file, password: 'una clave larga' });
  assert.equal(r.imported, 2);
  assert.equal(r.proxies, 1);
  assert.equal(r.extensions, 1);
  const got = s.getProfile(p1.id);
  assert.equal(got.name, 'Ads Cliente A');
  assert.equal(got.purpose, 'facebook');
  assert.deepEqual(got.fingerprint, (await (async () => service(A).getProfile(p1.id))()).fingerprint);
  process.env.MELCAMU_DATA_DIR = B;
  const dir = profileDataDir(p1.id);
  assert.equal(fs.readFileSync(path.join(dir, 'cookies.sqlite'), 'utf8'), 'cookies de Ads Cliente A');
  assert.ok(fs.readFileSync(path.join(dir, 'storage', 'default', 'https+++www.facebook.com', 'idb.sqlite')).equals(big));
  assert.ok(!fs.existsSync(path.join(dir, 'cache2')));
  assert.equal(s.store.proxy(got.proxyId).password, 'clave-proxy');
  assert.ok(s.store.folder(got.folderId));
  assert.ok(fs.existsSync(path.join(B, 'extensions', ext.id, 'manifest.json')));
  // Importar otra vez: no duplica.
  const again = await s.importBackup({ file, password: 'una clave larga' });
  assert.equal(again.imported, 0);
  assert.equal(again.skipped.length, 2);
  assert.equal(s.store.data.profiles.length, 2);
});

test('exportar solo los perfiles elegidos', async () => {
  const s = service(A);
  const one = path.join(A, 'uno.melcamu');
  await assert.rejects(s.exportBackup({ file: one, password: 'una clave larga', profileIds: [] }), /al menos un perfil/);
  const r = await s.exportBackup({ file: one, password: 'una clave larga', profileIds: [p2.id] });
  assert.equal(r.profiles, 1);
  const C = tmp('melcamu-pcC-');
  const c = service(C);
  const imp = await c.importBackup({ file: one, password: 'una clave larga' });
  assert.equal(imp.imported, 1);
  assert.equal(c.store.data.profiles[0].name, 'Tienda');
  assert.equal(imp.proxies, 0); // el proxy era del otro perfil
});

test('importar recupera perfiles que estaban en la papelera (y deja los activos)', async () => {
  const s = service(B);
  await s.trashProfile(p1.id); // como el usuario: exporta, manda a la papelera, importa
  process.env.MELCAMU_DATA_DIR = B;
  fs.writeFileSync(path.join(profileDataDir(p1.id), 'cookies.sqlite'), 'cookies viejas');
  const r = await s.importBackup({ file, password: 'una clave larga' });
  assert.equal(r.imported, 1);
  assert.deepEqual(r.restored, ['Ads Cliente A']);
  assert.deepEqual(r.skipped, ['Tienda']);
  const back = s.getProfile(p1.id);
  assert.equal(back.deletedAt, undefined);
  assert.equal(s.store.data.profiles.filter((p) => p.id === p1.id).length, 1);
  process.env.MELCAMU_DATA_DIR = B;
  assert.equal(fs.readFileSync(path.join(profileDataDir(p1.id), 'cookies.sqlite'), 'utf8'), 'cookies de Ads Cliente A');
});
