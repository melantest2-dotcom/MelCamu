import path from 'node:path';
import { createRequire } from 'node:module';
import Database from 'better-sqlite3';

/**
 * Elección de la GPU (WebGL) de una huella.
 *
 * Firefox no reporta el modelo exacto de la GPU: agrupa las tarjetas en pocos nombres genéricos
 * ("Radeon HD 3200 Graphics, or similar"). La base de Camoufox trae esos grupos con su peso real
 * por sistema operativo. Aquí se usan esos pesos, pero se descartan los valores que delatan:
 * renderizadores por software (máquinas virtuales y bots), variantes raras sin "or similar"
 * y combinaciones imposibles (Direct3D en macOS).
 */

const OS_COLUMN = { windows: 'win', macos: 'mac', linux: 'lin' };
const SOFTWARE = /SwiftShader|Basic Render|llvmpipe|Software/i;

const require = createRequire(import.meta.url);
const DB_PATH = path.join(path.dirname(require.resolve('camoufox-js')), 'data-files', 'webgl_data.db');

let cache = null;

function loadCandidates() {
  if (cache) return cache;
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  try {
    const rows = db.prepare('SELECT vendor, renderer, win, mac, lin FROM webgl_fingerprints').all();
    cache = {};
    for (const [os, col] of Object.entries(OS_COLUMN)) {
      const merged = new Map();
      for (const r of rows) {
        if (!(r[col] > 0) || !isAcceptable(os, r.renderer)) continue;
        const key = `${r.vendor}\u0000${r.renderer}`;
        merged.set(key, { vendor: r.vendor, renderer: r.renderer, weight: (merged.get(key)?.weight || 0) + r[col] });
      }
      cache[os] = [...merged.values()].sort((a, b) => b.weight - a.weight);
    }
    return cache;
  } finally {
    db.close();
  }
}

export function isAcceptable(os, renderer) {
  if (SOFTWARE.test(renderer)) return false;
  if (!/, or similar$/.test(renderer)) return false;
  if (os === 'macos' && /Direct3D|ANGLE/.test(renderer)) return false;
  return true;
}

/** GPUs aceptables para un sistema, con su peso relativo (suma 1). */
export function gpuCandidates(os) {
  const list = loadCandidates()[os];
  if (!list?.length) throw new Error(`No hay GPUs para ${os}`);
  const total = list.reduce((s, g) => s + g.weight, 0);
  return list.map((g) => ({ vendor: g.vendor, renderer: g.renderer, share: g.weight / total }));
}

/** Elige una GPU al azar respetando la distribución real de Firefox. */
export function pickGpu(os, random = Math.random) {
  const list = gpuCandidates(os);
  let x = random();
  for (const g of list) {
    x -= g.share;
    if (x <= 0) return { vendor: g.vendor, renderer: g.renderer };
  }
  return { vendor: list[0].vendor, renderer: list[0].renderer };
}

/**
 * Ajusta los núcleos de CPU a la GPU elegida cuando la combinación no existe:
 * un Mac con Apple Silicon tiene 8, 10 o 12 núcleos (M1–M3 y sus variantes Pro).
 */
export function coherentCores(os, renderer, cores) {
  if (os === 'macos' && /Apple M\d/.test(renderer)) {
    const valid = [8, 10, 12];
    return valid.reduce((best, v) => (Math.abs(v - cores) < Math.abs(best - cores) ? v : best), valid[0]);
  }
  return cores;
}
