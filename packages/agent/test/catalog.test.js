import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

process.env.MELCAMU_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'melcamu-catalog-'));
const { CATALOG, resolveXpiUrl } = await import('../src/catalog.js');
const { Store } = await import('../src/store.js');
const { Launcher } = await import('../src/launcher.js');
const { Service } = await import('../src/service.js');

/** Respuestas falsas de addons.mozilla.org: nada sale a internet en las pruebas. */
function fakeAmo() {
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 2, name: 'Cookie-Editor', version: '1.13.0', browser_specific_settings: { gecko: { id: 'cookie@test' } } })));
  const xpi = zip.toBuffer();
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).startsWith('https://addons.mozilla.org/api/v5/addons/addon/cookie-editor/'))
      return new Response(JSON.stringify({ current_version: { file: { url: 'https://addons.mozilla.org/firefox/downloads/file/1/cookie_editor-1.13.0.xpi' } } }));
    if (String(url).startsWith('https://addons.mozilla.org/api/v5/addons/addon/')) return new Response('{}', { status: 404 });
    if (String(url).endsWith('.xpi')) return new Response(xpi);
    return new Response('', { status: 404 });
  };
  return { fetchImpl, calls };
}

test('el catálogo trae bloqueadores y herramientas de publicidad, sin repetidos', () => {
  const slugs = CATALOG.map((c) => c.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.ok(CATALOG.some((c) => c.category === 'blockers'));
  assert.ok(CATALOG.some((c) => c.category === 'ads'));
});

test('resolveXpiUrl entiende nombre, página de la tienda y enlace .xpi', async () => {
  const { fetchImpl } = fakeAmo();
  const xpi = 'https://addons.mozilla.org/firefox/downloads/file/1/cookie_editor-1.13.0.xpi';
  assert.deepEqual(await resolveXpiUrl('cookie-editor', fetchImpl), { url: xpi, slug: 'cookie-editor' });
  assert.deepEqual(await resolveXpiUrl('https://addons.mozilla.org/es-ES/firefox/addon/cookie-editor/?utm_source=x', fetchImpl), { url: xpi, slug: 'cookie-editor' });
  assert.deepEqual(await resolveXpiUrl('https://example.com/mi.xpi', fetchImpl), { url: 'https://example.com/mi.xpi', slug: null });
  await assert.rejects(resolveXpiUrl('no-existe', fetchImpl), /No se encontró/);
  await assert.rejects(resolveXpiUrl('http://example.com/mi.xpi', fetchImpl), /https/);
});

test('instalar desde la tienda: queda en la biblioteca y el catálogo la marca', async () => {
  const s = new Service(new Store(path.join(process.env.MELCAMU_DATA_DIR, 'db.json')), new Launcher(null));
  s.launcher.store = s.store;
  const { fetchImpl } = fakeAmo();
  const ext = await s.installExtensionFromUrl({ url: 'cookie-editor' }, fetchImpl);
  assert.equal(ext.name, 'Cookie-Editor');
  assert.equal(ext.source.slug, 'cookie-editor');
  assert.ok(s.extensionCatalog().find((c) => c.slug === 'cookie-editor').installed);
  // Reinstalar actualiza la misma, no la duplica.
  await s.installExtensionFromUrl({ url: 'cookie-editor' }, fetchImpl);
  assert.equal(s.listExtensions().length, 1);
});

test('proxy: alta por campos, edición que conserva la clave y enlace para cambiar IP', async () => {
  const s = new Service(new Store(path.join(process.env.MELCAMU_DATA_DIR, 'db2.json')), new Launcher(null));
  const p = await s.createProxy({ type: 'socks5', host: '203.0.113.5', port: 1080, username: 'u', password: 'secreta', label: 'Móvil', rotateUrl: 'https://proveedor.example/rotar?k=1' });
  assert.equal(p.rotateUrl, 'https://proveedor.example/rotar?k=1');
  assert.equal(p.password, undefined); // nunca se devuelve la contraseña
  await s.updateProxy(p.id, { type: 'socks5', host: '203.0.113.6', port: 1081, username: 'u', password: '' });
  const saved = s.store.proxy(p.id);
  assert.equal(saved.host, '203.0.113.6');
  assert.equal(saved.password, 'secreta');
  await assert.rejects(s.createProxy({ host: 'h', port: 1, rotateUrl: 'javascript:alert(1)' }), /http/);
});

test('asignar una extensión a perfiles concretos (y quitarla de los demás)', async () => {
  const s = new Service(new Store(path.join(process.env.MELCAMU_DATA_DIR, 'db3.json')), new Launcher(null));
  const { fetchImpl } = fakeAmo();
  const ext = await s.installExtensionFromUrl({ url: 'cookie-editor' }, fetchImpl);
  const a = await s.createProfile({ name: 'A', os: 'windows' });
  const b = await s.createProfile({ name: 'B', os: 'windows' });
  const c = await s.createProfile({ name: 'C', os: 'windows', extensionIds: [ext.id] });
  const r = await s.assignExtension(ext.id, { profileIds: [a.id, b.id] });
  assert.equal(r.profileCount, 2);
  assert.ok(s.getProfile(a.id).extensionIds.includes(ext.id));
  assert.ok(!s.getProfile(c.id).extensionIds.includes(ext.id));
  await assert.rejects(s.assignExtension(ext.id, { profileIds: ['no-existe'] }), /no existe/);
});
