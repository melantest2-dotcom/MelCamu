// Prueba de punta a punta del agente: node test/e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { firefox } from 'playwright-core';
import http from 'node:http';
import AdmZip from 'adm-zip';

process.env.MELCAMU_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'melcamu-e2e-'));
const { startAgent } = await import('../src/index.js');
const agent = await startAgent({ port: 0 });
const base = `http://127.0.0.1:${agent.port}`;
const api = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'x-api-key': agent.apiKey, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${data.error}`);
  return data;
};
const step = (s) => console.log('✓', s);

try {
  assert.equal((await fetch(base + '/profiles')).status, 401); step('sin clave → 401');
  const status = await new Promise((res) => http.get({ host: '127.0.0.1', port: agent.port, path: '/health', headers: { host: 'evil.com', 'x-api-key': agent.apiKey } }, (r) => { r.resume(); res(r.statusCode); }));
  assert.equal(status, 403); step('Host ajeno → 403');

  const folder = await api('POST', '/folders', { name: 'Cliente A' });
  const prof = await api('POST', '/profiles', { name: 'Prueba', os: 'windows', folderId: folder.id, tags: 'ads, test' });
  assert.deepEqual(prof.tags, ['ads', 'test']); step(`perfil creado: ${prof.fingerprint.screen}, ${prof.fingerprint.webglRenderer}`);

  const probe = async () => {
    const { wsEndpoint } = await api('POST', `/profiles/${prof.id}/start`, { headless: true });
    const browser = await firefox.connect(wsEndpoint); // como lo haría el script del usuario
    const ctx = browser.contexts()[0];
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto('https://example.com');
    const fp = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 200; c.height = 50;
      const g = c.getContext('2d'); g.font = '18px Arial'; g.fillText('MelCamu7 ✓', 4, 30);
      return { ua: navigator.userAgent, cores: navigator.hardwareConcurrency, screen: `${screen.width}x${screen.height}`, canvas: c.toDataURL().slice(-40), tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
    });
    return { browser, ctx, fp };
  };

  const a = await probe();
  assert.equal((await api('GET', `/profiles/${prof.id}`)).status, 'running'); step('estado running');
  await a.ctx.addCookies([{ name: 'sesion', value: 'abc', domain: 'example.com', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }]);
  await a.browser.close();
  await api('POST', `/profiles/${prof.id}/stop`);
  assert.equal((await api('GET', `/profiles/${prof.id}`)).status, 'stopped'); step('cerrado');

  const b = await probe();
  // El lienzo lleva ruido por sesión como Firefox 152 real (baselineFingerprintingProtection),
  // así que se compara todo lo demás.
  const { canvas: ca, ...restA } = a.fp;
  const { canvas: cb, ...restB } = b.fp;
  assert.deepEqual(restB, restA); step(`huella idéntica en la segunda apertura (${a.fp.ua.slice(0, 60)}…, ${a.fp.screen}, ${a.fp.cores} núcleos, ${a.fp.tz})`);
  const kept = (await b.ctx.cookies()).find((c) => c.name === 'sesion');
  assert.equal(kept?.value, 'abc'); step('cookie conservada en la carpeta del perfil');
  await b.browser.close();
  await api('POST', `/profiles/${prof.id}/stop`);

  const exp = await api('GET', `/profiles/${prof.id}/cookies?format=netscape`);
  assert.match(exp.data, /sesion\tabc/); step('exportar cookies (Netscape) con el perfil cerrado');
  const imp = await api('POST', `/profiles/${prof.id}/cookies`, { data: JSON.stringify([{ name: 'x', value: '1', domain: '.example.org', path: '/' }]) });
  assert.equal(imp.imported, 1); step('importar cookies (JSON)');

  // Extensión de prueba: script de contenido que marca la página.
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({
    manifest_version: 2, name: 'Marcador', version: '1.0',
    browser_specific_settings: { gecko: { id: 'marcador@test' } },
    content_scripts: [{ matches: ['<all_urls>'], js: ['c.js'], run_at: 'document_start' }],
  })));
  zip.addFile('c.js', Buffer.from("document.documentElement.dataset.mc = 'ok';"));
  const ext = await api('POST', '/extensions', { fileName: 'marcador.xpi', dataBase64: zip.toBuffer().toString('base64') });
  assert.equal(ext.name, 'Marcador');
  await api('PATCH', `/profiles/${prof.id}`, { extensionIds: [ext.id] });
  {
    const { wsEndpoint } = await api('POST', `/profiles/${prof.id}/start`, { headless: true });
    const browser = await firefox.connect(wsEndpoint);
    const ctx = browser.contexts()[0];
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto('https://example.com');
    await page.waitForFunction(() => document.documentElement.dataset.mc === 'ok', null, { timeout: 15000 });
    await browser.close();
    await api('POST', `/profiles/${prof.id}/stop`);
  }
  step('extensión instalada desde .xpi y cargada en el perfil');
  const again = await api('POST', '/extensions', { fileName: 'marcador.xpi', dataBase64: zip.toBuffer().toString('base64') });
  assert.equal(again.updated, true); assert.equal((await api('GET', '/extensions')).length, 1); step('reinstalar la misma extensión la actualiza');

  // Ajustes avanzados de la huella: lo que pone el usuario es lo que ve la página.
  const opts = await api('GET', '/fingerprint/options?os=windows');
  const gpuPick = opts.gpus.find((g) => /Intel/.test(g.renderer)) || opts.gpus[0];
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:152.0) Gecko/20100101 Firefox/152.0';
  const adv = await api('POST', '/profiles', {
    name: 'Avanzado',
    os: 'windows',
    webgl: { vendor: gpuPick.vendor, renderer: gpuPick.renderer },
    advanced: {
      userAgent: { mode: 'manual', value: ua },
      hardwareConcurrency: { mode: 'manual', value: 12 },
      screen: { mode: 'manual', width: 1600, height: 900 },
      timezone: { mode: 'manual', value: 'Asia/Tokyo' },
      language: { mode: 'manual', value: 'fr-FR' },
      doNotTrack: { mode: 'manual', value: '1' },
      mediaDevices: { mode: 'manual', micros: 2, webcams: 0, speakers: 1 },
    },
  });
  {
    const { wsEndpoint } = await api('POST', `/profiles/${adv.id}/start`, { headless: true });
    const browser = await firefox.connect(wsEndpoint);
    const ctx = browser.contexts()[0];
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto('https://example.com');
    const seen = await page.evaluate(async () => {
      const gl = document.createElement('canvas').getContext('webgl');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const devs = await navigator.mediaDevices.enumerateDevices();
      return {
        ua: navigator.userAgent, cores: navigator.hardwareConcurrency, screen: `${screen.width}x${screen.height}`,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: navigator.language, dnt: navigator.doNotTrack,
        renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        mics: devs.filter((d) => d.kind === 'audioinput').length, cams: devs.filter((d) => d.kind === 'videoinput').length,
      };
    });
    assert.equal(seen.ua, ua);
    assert.equal(seen.cores, 12);
    assert.equal(seen.screen, '1600x900');
    assert.equal(seen.tz, 'Asia/Tokyo');
    assert.equal(seen.lang, 'fr-FR');
    assert.equal(seen.dnt, '1');
    assert.equal(seen.renderer, gpuPick.renderer);
    assert.equal(seen.mics, 2);
    assert.equal(seen.cams, 0);
    await browser.close();
    await api('POST', `/profiles/${adv.id}/stop`);
    step(`ajustes manuales aplicados: ${seen.cores} núcleos, ${seen.screen}, ${seen.tz}, ${seen.lang}, GPU ${seen.renderer.slice(0, 30)}…, ${seen.mics} micrófonos`);
  }
  await assert.rejects(api('PATCH', `/profiles/${adv.id}`, { advanced: { userAgent: { mode: 'manual', value: 'Chrome' } } }));
  const tested = await api('POST', '/proxies/test', { text: '127.0.0.1:9' });
  assert.equal(tested.ok, false);
  const withProxy = await api('PATCH', `/profiles/${adv.id}`, { proxyText: 'usr:pw@10.1.2.3:3128' });
  assert.ok(withProxy.proxyId);
  step('validaciones, prueba de proxy escrito y proxy asignado directamente desde el perfil');

  const other = await api('POST', `/profiles/${prof.id}/clone`);
  assert.notEqual(other.fingerprint.userAgent + other.fingerprint.screen + other.fingerprint.webglRenderer, '' ); step('clon creado con huella nueva');

  const bulk = await api('POST', '/profiles/bulk', { count: 5, namePrefix: 'Lote', proxiesText: '10.0.0.1:8080\n10.0.0.2:8080:u:p\nbasura' });
  assert.equal(bulk.created.length, 5); assert.equal(bulk.proxyErrors.length, 1);
  assert.equal(new Set(bulk.created.map((p) => p.proxyId)).size, 2); step('creación masiva: 5 perfiles, 2 proxies repartidos, 1 línea con error');
  const proxies = await api('GET', '/proxies');
  assert.ok(proxies.every((p) => !('password' in p))); step('la lista de proxies no expone contraseñas');

  await api('DELETE', `/profiles/${prof.id}`);
  assert.equal((await api('GET', '/profiles?trash=1')).length, 1);
  await api('POST', `/profiles/${prof.id}/restore`);
  assert.equal((await api('GET', '/profiles?trash=1')).length, 0); step('papelera y restaurar');

  const log = await api('GET', `/activity?profileId=${prof.id}`);
  assert.ok(log.some((e) => e.action === 'profile.cookies.export')); step(`historial: ${log.length} eventos del perfil`);
  console.log('\nTODO OK');
} finally {
  await agent.stop();
}
