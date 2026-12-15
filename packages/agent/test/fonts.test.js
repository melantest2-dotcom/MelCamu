import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileFonts, SYSTEM_FONT } from '../src/fonts.js';

const installed = [
  'Arial', 'Calibri', 'Segoe UI', 'Segoe UI Variable Small', 'Sitka Small', 'Cascadia Mono', 'Times New Roman',
  ...Array.from({ length: 60 }, (_, i) => `App Font ${i}`),
];

test('nunca oculta fuentes del sistema y oculta 8–24 de programas', () => {
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    const shown = profileFonts(id, ['Arial'], installed);
    const hidden = installed.filter((f) => !shown.includes(f));
    assert.ok(hidden.length >= 8 && hidden.length <= 24, `${hidden.length}`);
    assert.ok(hidden.every((f) => !SYSTEM_FONT.test(f)), hidden.join());
    for (const f of ['Segoe UI Variable Small', 'Sitka Small', 'Cascadia Mono', 'Calibri']) assert.ok(shown.includes(f));
  }
});

test('el mismo perfil siempre igual; perfiles distintos, listas distintas', () => {
  assert.deepEqual(profileFonts('perfil-1', [], installed), profileFonts('perfil-1', [], installed));
  assert.notDeepEqual(profileFonts('perfil-1', [], installed), profileFonts('perfil-2', [], installed));
  assert.equal(profileFonts('x', [], null), null);
});
