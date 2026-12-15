import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { enableRealSearchEngines, ensureWindowScript, withWindowScript } from '../src/browser.js';
import { identityCss } from '../src/identity.js';

const SELECTOR = 'moz-src/toolkit/components/search/SearchEngineSelector.sys.mjs';
const PATCHED_BY_CAMOUFOX = `class X {
  async #getConfiguration(firstTime = true) {
    if (true) {
      return [{ "appliesTo": [{ "webExtension": { "id": "none@mozilla.org" } }] }];
    }
    let result = [];
  }
}`;

test('desactiva la lista falsa de buscadores de Camoufox y guarda copia', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-omni-'));
  const omni = path.join(dir, 'omni.ja');
  const zip = new AdmZip();
  zip.addFile(SELECTOR, Buffer.from(PATCHED_BY_CAMOUFOX));
  zip.addFile('otro.txt', Buffer.from('sin cambios'));
  zip.writeZip(omni);

  assert.equal(enableRealSearchEngines(omni), true);
  const after = new AdmZip(omni);
  assert.match(after.getEntry(SELECTOR).getData().toString(), /async #getConfiguration\(firstTime = true\) \{\s*if \(false\) \{/);
  assert.equal(after.getEntry('otro.txt').getData().toString(), 'sin cambios');
  assert.ok(fs.existsSync(`${omni}.camoufox`));
  // Segunda vez: ya está corregido, no toca nada.
  assert.equal(enableRealSearchEngines(omni), false);
});

test('la etiqueta lleva el nombre del perfil (escapado) y el botón «+»', () => {
  const css = identityCss({ name: 'Ventas "A" \\ 1\nx', color: '#e5484d' });
  assert.ok(css.includes('content: "Ventas \\"A\\" \\\\ 1 x";'));
  assert.ok(css.includes('border-inline-start: 4px solid #e5484d;'));
  assert.ok(css.includes('#tabs-newtab-button { display: flex !important; }'));
});

test('camoufox.cfg recibe el código de ventana una sola vez y guarda el original', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'melcamu-cfg-'));
  const exe = path.join(dir, 'camoufox.exe');
  const cfg = path.join(dir, 'camoufox.cfg');
  fs.writeFileSync(cfg, '// cabecera\ndefaultPref("a", 1);\n');
  assert.equal(ensureWindowScript(exe), true);
  const once = fs.readFileSync(cfg, 'utf8');
  assert.ok(once.startsWith('// cabecera\ndefaultPref("a", 1);\n'));
  assert.ok(once.includes('userChrome.css') && once.includes('AUTHOR_SHEET'));
  assert.ok(once.includes('PersonalToolbar')); // marcadores debajo del buscador
  assert.equal(ensureWindowScript(exe), false); // ya estaba
  assert.equal(withWindowScript(once), once);
  assert.equal(fs.readFileSync(`${cfg}.camoufox`, 'utf8'), '// cabecera\ndefaultPref("a", 1);\n');
});
