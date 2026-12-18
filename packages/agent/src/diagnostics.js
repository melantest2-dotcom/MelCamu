import fs from 'node:fs';
import path from 'node:path';
import { camoufoxPath, INSTALL_DIR } from 'camoufox-js/dist/pkgman.js';
import { downloadMMDB } from 'camoufox-js/dist/locale.js';
import { publicIP } from 'camoufox-js/dist/ip.js';
import { dataDir } from './paths.js';
import { browserState, ensureBrowser } from './browser-install.js';

const TIMEOUT_MS = 25000;
const GEOIP_MIN_BYTES = 5 * 1024 * 1024; // la base real pesa ~50 MB; menos que esto es una descarga cortada

/** Espera como máximo `ms`; si no llega, falla con un mensaje claro. */
function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what}: sin respuesta en ${Math.round(ms / 1000)} s`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function fetchOk(url, what) {
  const res = await withTimeout(fetch(url, { method: 'HEAD', redirect: 'follow' }), TIMEOUT_MS, what);
  if (!res.ok && res.status !== 405) throw new Error(`${what}: respondió HTTP ${res.status}`);
  return `${what}: ok`;
}

// camoufox-js la guarda en la raíz de Camoufox (no en la carpeta de la versión).
function geoipFile() {
  return path.join(INSTALL_DIR.toString(), 'GeoLite2-City.mmdb');
}

/** Cada comprobación devuelve un texto si va bien o lanza un error con el motivo. */
const CHECKS = [
  {
    id: 'data',
    label: 'Carpeta de datos del programa',
    run: async () => {
      const probe = path.join(dataDir(), `.prueba-${process.pid}`);
      fs.writeFileSync(probe, 'ok');
      fs.rmSync(probe, { force: true });
      return dataDir();
    },
  },
  {
    id: 'browser',
    label: 'Navegador de los perfiles (Camoufox)',
    run: async () => {
      if (browserState().status !== 'ready') await withTimeout(ensureBrowser(), 15 * 60 * 1000, 'descarga de Camoufox');
      return 'instalado';
    },
  },
  {
    id: 'addon',
    label: 'Bloqueador uBlock Origin incluido',
    run: async () => {
      const dir = path.join(camoufoxPath(false).toString(), 'addons', 'UBO');
      if (!fs.existsSync(path.join(dir, 'manifest.json'))) throw new Error('falta en la instalación del navegador');
      return 'incluido';
    },
  },
  {
    id: 'github',
    label: 'Acceso a GitHub (descarga del navegador)',
    run: () => fetchOk('https://api.github.com/', 'GitHub'),
  },
  {
    id: 'geoip',
    label: 'Base de ubicación GeoIP (~50 MB, la primera vez)',
    run: async () => {
      const file = geoipFile();
      const size = () => (fs.existsSync(file) ? fs.statSync(file).size : 0);
      if (size() < GEOIP_MIN_BYTES) {
        // Se descarga ahora, con su tiempo límite, para no esperar a que se abra un perfil.
        await withTimeout(downloadMMDB(), 10 * 60 * 1000, 'descarga de GeoIP');
      }
      if (size() < GEOIP_MIN_BYTES) throw new Error('la descarga terminó pero el archivo está incompleto');
      return `${Math.round(size() / 1e6)} MB`;
    },
  },
  {
    id: 'ip',
    label: 'Consulta de IP pública (ubicación del perfil)',
    run: async () => {
      const ip = await withTimeout(publicIP(undefined), TIMEOUT_MS, 'consulta de IP');
      return ip;
    },
  },
  {
    id: 'web',
    label: 'Acceso a sitios web',
    run: () => fetchOk('https://example.com/', 'example.com'),
  },
];

/** Ejecuta todas las comprobaciones (una por una) y devuelve el resultado de cada una. */
export async function runDiagnostics() {
  const results = [];
  for (const c of CHECKS) {
    const started = Date.now();
    try {
      const detail = await c.run();
      results.push({ id: c.id, label: c.label, ok: true, detail: String(detail), ms: Date.now() - started });
    } catch (e) {
      results.push({ id: c.id, label: c.label, ok: false, detail: e?.message || String(e), ms: Date.now() - started });
    }
  }
  return { ok: results.every((r) => r.ok), checkedAt: new Date().toISOString(), results };
}
