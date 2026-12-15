import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MELCAMU_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'melcamu-purpose-'));
const { writeIdentityAddon } = await import('../src/identity.js');
const { PRESETS, cleanBookmarks, profileBookmarks, profileAdblock } = await import('../src/presets.js');
const { toolbarPrefs } = await import('../src/launcher.js');

const settingsOf = (dir) => {
  const src = fs.readFileSync(path.join(dir, 'background.js'), 'utf8');
  return JSON.parse(src.slice('const S = '.length, src.indexOf(';\n')));
};

test('cada uso trae marcadores válidos; los de anuncios van sin bloqueador', () => {
  for (const [id, p] of Object.entries(PRESETS)) {
    assert.deepEqual(cleanBookmarks(p.bookmarks), p.bookmarks, id);
  }
  assert.deepEqual(PRESETS.facebook.bookmarks.map((b) => b.title), ['Facebook', 'BM', 'CP', 'Fans', 'Pagos', 'Calidad']);
  assert.equal(PRESETS.facebook.adblock, false);
  assert.equal(PRESETS.tiktok.adblock, false);
  assert.equal(PRESETS.general.adblock, true);
});

test('marcadores escritos a mano: se completan y se descartan los inválidos', () => {
  assert.deepEqual(cleanBookmarks([{ title: '', url: 'tiktok.com' }, { title: 'Mal', url: 'javascript:alert(1)' }, { title: 'Nada', url: '' }, { title: 'Shop', url: 'https://www.amazon.com/' }]), [
    { title: 'tiktok.com', url: 'https://tiktok.com/' },
    { title: 'Shop', url: 'https://www.amazon.com/' },
  ]);
});

test('perfiles viejos (sin lista propia) usan los de su uso; la lista propia manda', () => {
  assert.equal(profileBookmarks({ purpose: 'facebook' }).length, 6);
  assert.equal(profileAdblock({ purpose: 'facebook' }), false);
  assert.deepEqual(profileBookmarks({ purpose: 'facebook', bookmarks: [] }), []);
  assert.equal(profileAdblock({ purpose: 'facebook', adblock: true }), true);
});

test('el complemento recibe la lista del perfil', () => {
  const list = [{ title: 'Mi tienda', url: 'https://shop.example/' }];
  const dir = writeIdentityAddon({ id: 'b1', name: 'Tienda', color: '#0090ff', purpose: 'general', bookmarks: list });
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).permissions.includes('bookmarks'));
  assert.deepEqual(settingsOf(dir).bookmarks, list);
});

test('con marcadores, la fila de marcadores se ve siempre', () => {
  assert.equal(toolbarPrefs(true)['browser.toolbars.bookmarks.visibility'], 'always');
  assert.equal(toolbarPrefs(false)['browser.toolbars.bookmarks.visibility'], 'newtab');
});
