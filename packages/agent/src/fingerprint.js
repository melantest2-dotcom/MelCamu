import { launchOptions } from 'camoufox-js';
import { pickGpu, coherentCores, gpuCandidates, isAcceptable } from './gpu.js';
import { sampleWebGL } from 'camoufox-js/dist/webgl/sample.js';
import { ensureBrowser } from './browser-install.js';

export const SUPPORTED_OS = ['windows', 'macos', 'linux'];

/**
 * Claves que NO forman parte de la huella fija: dependen de la máquina (rutas de complementos)
 * o de la IP del proxy (ubicación, zona horaria, idioma, WebRTC) y se recalculan en cada apertura.
 */
const VOLATILE = [/^addons$/, /^geolocation:/, /^timezone$/, /^locale:/, /^webrtc:/];

export function readCamouConfig(env) {
  const keys = Object.keys(env)
    .filter((k) => /^CAMOU_CONFIG_\d+$/.test(k))
    .sort((a, b) => Number(a.split('_')[2]) - Number(b.split('_')[2]));
  if (!keys.length) throw new Error('Camoufox no devolvió configuración');
  return JSON.parse(keys.map((k) => env[k]).join(''));
}

/**
 * Nota sobre el lienzo (canvas): Firefox 152 trae activada `privacy.baselineFingerprintingProtection`,
 * que añade ruido por sesión y por sitio. Se deja activa a propósito porque así se comporta un Firefox
 * real; el resto de la huella (pantalla, GPU, fuentes, núcleos, agente de usuario, semillas) queda fijo.
 *
 * Genera una huella coherente nueva (dispositivo real: sistema, pantalla, GPU, fuentes, semillas
 * de canvas y audio). Se guarda en el perfil y se reutiliza tal cual en cada apertura.
 */
export async function generateFingerprint(os = 'windows') {
  if (!SUPPORTED_OS.includes(os)) throw new Error(`Sistema no soportado: ${os}`);
  // Pantallas comunes de escritorio: evita monitores ultra anchos poco creíbles.
  const screen = { minWidth: 1280, maxWidth: 2560, minHeight: 720, maxHeight: 1600 };
  await ensureBrowser(); // la primera vez descarga Camoufox (ver browser-install.js)
  const gpu = pickGpu(os);
  const opts = await launchOptions({
    os,
    screen,
    webgl_config: [gpu.vendor, gpu.renderer],
    headless: false,
    i_know_what_im_doing: true,
    env: {},
  });
  const config = readCamouConfig(opts.env);
  for (const key of Object.keys(config)) {
    if (VOLATILE.some((re) => re.test(key))) delete config[key];
  }
  const cores = config['navigator.hardwareConcurrency'];
  if (typeof cores === 'number') config['navigator.hardwareConcurrency'] = coherentCores(os, gpu.renderer, cores);
  return { os, config, prefs: opts.firefoxUserPrefs || {}, createdAt: new Date().toISOString() };
}

const OS_CODE = { windows: 'win', macos: 'mac', linux: 'lin' };

/** Cambia la GPU de una huella por otro par fabricante/renderer válido para su sistema. */
export async function setWebgl(fp, vendor, renderer) {
  if (!isAcceptable(fp.os, renderer) || !gpuCandidates(fp.os).some((g) => g.vendor === vendor && g.renderer === renderer)) {
    throw Object.assign(new Error('Esa GPU no corresponde a este sistema operativo'), { status: 400 });
  }
  const { webGl2Enabled, ...data } = await sampleWebGL(OS_CODE[fp.os], vendor, renderer);
  const config = { ...fp.config };
  for (const k of Object.keys(config)) if (/^webGl2?:/.test(k)) delete config[k];
  Object.assign(config, data);
  return { ...fp, config, prefs: { ...fp.prefs, 'webgl.enable-webgl2': webGl2Enabled } };
}

export function gpuOptions(os) {
  return gpuCandidates(os).map((g) => ({ vendor: g.vendor, renderer: g.renderer, share: Math.round(g.share * 1000) / 10 }));
}

/** Detalle completo para la pestaña avanzada (incluye la lista de fuentes). */
export function details(fp) {
  const c = fp?.config || {};
  return {
    ...summarize(fp),
    availScreen: c['screen.availWidth'] ? `${c['screen.availWidth']}x${c['screen.availHeight']}` : undefined,
    colorDepth: c['screen.colorDepth'],
    oscpu: c['navigator.oscpu'],
    appVersion: c['navigator.appVersion'],
    fontList: Array.isArray(c.fonts) ? c.fonts : [],
    webgl2: Boolean(fp?.prefs?.['webgl.enable-webgl2']),
  };
}

/** Resumen legible de la huella para la interfaz. */
export function summarize(fp) {
  const c = fp?.config || {};
  return {
    os: fp?.os,
    userAgent: c['navigator.userAgent'],
    platform: c['navigator.platform'],
    screen: c['screen.width'] ? `${c['screen.width']}x${c['screen.height']}` : undefined,
    cpuCores: c['navigator.hardwareConcurrency'],
    webglVendor: c['webGl:vendor'],
    webglRenderer: c['webGl:renderer'],
    fonts: Array.isArray(c.fonts) ? c.fonts.length : undefined,
  };
}
