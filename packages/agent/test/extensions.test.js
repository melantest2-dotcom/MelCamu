import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

process.env.MELCAMU_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-ext-'));
const { unpackXpi, extensionDir } = await import('../src/extensions.js');
const { readableText } = await import('../src/identity.js');

const xpi = (files) => {
  const z = new AdmZip();
  for (const [name, content] of Object.entries(files)) z.addFile(name, Buffer.from(content));
  return z.toBuffer();
};

test('lee nombre, versión e id de Gecko, incluso con nombres traducidos', () => {
  const meta = unpackXpi(
    xpi({
      'manifest.json': JSON.stringify({ manifest_version: 2, name: '__MSG_appName__', version: '2.1', default_locale: 'es', applications: { gecko: { id: 'x@y' } } }),
      '_locales/es/messages.json': JSON.stringify({ appName: { message: 'Mi extensión' } }),
    }),
    'abc',
  );
  assert.deepEqual(meta, { name: 'Mi extensión', version: '2.1', geckoId: 'x@y', manifestVersion: 2 });
  assert.ok(fs.existsSync(path.join(extensionDir('abc'), 'manifest.json')));
});

test('rechaza archivos sin manifiesto, que no son zip o con rutas que salen de la carpeta', () => {
  assert.throws(() => unpackXpi(xpi({ 'a.txt': 'x' }), 'e1'), /manifest/);
  assert.throws(() => unpackXpi(Buffer.from('no soy zip'), 'e2'), /xpi/);
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from('{"name":"x","version":"1"}'));
  z.addFile('../../escape.txt', Buffer.from('x'));
  // adm-zip normaliza algunas rutas al crear; se fuerza el nombre malicioso en la entrada.
  z.getEntries().find((e) => e.entryName.endsWith('escape.txt')).entryName = '../../escape.txt';
  assert.throws(() => unpackXpi(z.toBuffer(), 'e3'), /no permitida/);
  assert.equal(fs.existsSync(path.join(process.env.MELCAMU_DATA_DIR, 'escape.txt')), false);
});

test('texto legible sobre el color del perfil', () => {
  assert.equal(readableText('#ffc53d'), '#15141a');
  assert.equal(readableText('#0090ff'), '#ffffff');
});
