import { test } from 'node:test';
import assert from 'node:assert/strict';
import { primaryLanguage } from '../src/locale.js';

test('idioma principal por país (nunca quechua ni guaraní)', async () => {
  const expected = { PE: 'es', BO: 'es', PY: 'es', US: 'en', BR: 'pt', BE: 'nl', CH: 'de', IN: 'en', MX: 'es', XX: 'en' };
  for (const [region, lang] of Object.entries(expected)) assert.equal(await primaryLanguage(region), lang, region);
});
