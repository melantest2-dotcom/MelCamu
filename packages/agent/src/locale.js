import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import xml2js from 'xml2js';

/**
 * Idioma del perfil según el país de la IP.
 *
 * Camoufox lo sortea en cada apertura según el porcentaje de hablantes del país: en Perú a veces
 * sale quechua (qu-PE) o aimara. Un navegador en quechua es rarísimo y Pixelscan lo marca como
 * «Masking»; además el idioma cambia entre sesiones. Aquí se elige siempre el idioma más hablado del
 * país entre los que existen como idioma de navegador, dando prioridad a los oficiales: determinista y
 * creíble.
 */

/** Idiomas con interfaz de navegador habitual (Firefox / Chrome). */
const BROWSER_LANGUAGES = new Set(
  ('af ar az be bg bn bs ca cs cy da de el en eo es et eu fa fi fil fr ga gl gu he hi hr hu hy id is it ja ka kk km kn ko ' +
    'lt lv mk ml mn mr ms my nb ne nl nn pa pl pt ro ru si sk sl sq sr sv sw ta te th tl tr uk ur uz vi zh').split(' '),
);

/** Excepciones donde el idioma más hablado no es el del navegador más común. */
const OVERRIDES = { PH: 'en', IN: 'en', PK: 'en', NG: 'en', KE: 'en', SG: 'en', MY: 'en', ZA: 'en' };

const require = createRequire(import.meta.url);
const TERRITORY_FILE = path.join(path.dirname(require.resolve('camoufox-js')), 'data-files', 'territoryInfo.xml');

let territories;

async function load() {
  if (territories) return territories;
  const xml = await xml2js.parseStringPromise(fs.readFileSync(TERRITORY_FILE));
  territories = new Map();
  for (const t of xml.territoryInfo.territory || []) {
    const langs = (t.languagePopulation || []).map((l) => ({
      code: l.$.type,
      pct: parseFloat(l.$.populationPercent || '0'),
      official: /official/.test(l.$.officialStatus || ''),
    }));
    territories.set(t.$.type, langs);
  }
  return territories;
}

/** Idioma principal (código de dos o tres letras) para un país ISO-3166, p. ej. 'PE' → 'es'. */
export async function primaryLanguage(region) {
  const code = String(region || '').toUpperCase();
  if (OVERRIDES[code]) return OVERRIDES[code];
  const langs = (await load()).get(code);
  if (!langs?.length) return 'en';
  const usable = langs
    .map((l) => ({ ...l, base: l.code.split('_')[0] }))
    .filter((l) => BROWSER_LANGUAGES.has(l.base))
    .sort((a, b) => Number(b.official) - Number(a.official) || b.pct - a.pct);
  return usable[0]?.base || 'en';
}
