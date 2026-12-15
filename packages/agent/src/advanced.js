/**
 * Ajustes avanzados de la huella de un perfil. Cada grupo tiene un modo:
 *   auto   → el valor de la huella generada (o calculado según la IP del proxy)
 *   real   → el valor real de este equipo (Camoufox no lo cambia)
 *   manual → el valor que escribe el usuario
 *   off    → desactivado (solo donde tiene sentido: WebGL, WebRTC, geolocalización, multimedia)
 *
 * `applyAdvanced` recibe la configuración que Camoufox va a usar y la modifica antes de abrir.
 * Firefox no tiene `navigator.deviceMemory` (solo Chrome): por eso no se ofrece; inventarlo delataría.
 */

export const PLATFORMS = {
  Win32: 'Windows NT 10.0; Win64; x64',
  MacIntel: 'Intel Mac OS X 10.15',
  'Linux x86_64': 'Linux x86_64',
};

export const DEFAULT_ADVANCED = {
  userAgent: { mode: 'auto', value: '', version: 152 }, // auto · version (Firefox concreto) · manual
  platform: { mode: 'auto', value: 'Win32' },
  hardwareConcurrency: { mode: 'auto', value: 8 },
  screen: { mode: 'auto', width: 1920, height: 1080 },
  devicePixelRatio: { mode: 'auto', value: 1 },
  canvas: { mode: 'auto' }, // auto = ruido propio del perfil · real = sin ruido
  audio: { mode: 'auto' },
  webgl: { mode: 'auto' }, // auto · off (el par fabricante/renderer se cambia en la huella)
  fonts: { mode: 'auto', list: [] },
  webrtc: { mode: 'auto', publicIp: '' }, // auto = IP del proxy · real · off · manual
  timezone: { mode: 'auto', value: '' }, // auto = según la IP · real · manual
  language: { mode: 'auto', value: '' }, // auto = según la IP · manual (ej. es-PE)
  geolocation: { mode: 'auto', latitude: 0, longitude: 0 }, // auto = según la IP · off · manual
  doNotTrack: { mode: 'auto', value: '1' }, // auto = sin señal · manual ('1' o '0')
  mediaDevices: { mode: 'auto', micros: 1, webcams: 1, speakers: 1 }, // auto · off · manual
  battery: { mode: 'auto', charging: true, level: 1 }, // auto · manual
};

const MODES = {
  userAgent: ['auto', 'version', 'manual'],
  platform: ['auto', 'manual'],
  hardwareConcurrency: ['auto', 'real', 'manual'],
  screen: ['auto', 'real', 'manual'],
  devicePixelRatio: ['auto', 'real', 'manual'],
  canvas: ['auto', 'real'],
  audio: ['auto', 'real'],
  webgl: ['auto', 'real', 'off'],
  fonts: ['auto', 'manual'],
  webrtc: ['auto', 'real', 'off', 'manual'],
  timezone: ['auto', 'real', 'manual'],
  language: ['auto', 'manual'],
  geolocation: ['auto', 'off', 'manual'],
  doNotTrack: ['auto', 'manual'],
  mediaDevices: ['auto', 'off', 'manual'],
  battery: ['auto', 'manual'],
};

const int = (v, min, max, def) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const num = (v, min, max, def) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

/** Valida y completa los ajustes que llegan de la interfaz o la API. */
export function normalizeAdvanced(input = {}) {
  const out = structuredClone(DEFAULT_ADVANCED);
  for (const [key, def] of Object.entries(DEFAULT_ADVANCED)) {
    const v = input[key];
    if (!v || typeof v !== 'object') continue;
    if (!MODES[key].includes(v.mode)) throw Object.assign(new Error(`Modo inválido en ${key}`), { status: 400 });
    out[key] = { ...def, mode: v.mode };
    if (key === 'userAgent' && v.mode === 'version') {
      out.userAgent.version = int(v.version, 115, 200, 152);
      continue;
    }
    if (v.mode !== 'manual') continue;
    switch (key) {
      case 'userAgent':
        if (!/^Mozilla\/5\.0 \(.+\) Gecko\/\d+ Firefox\/\d+/.test(String(v.value || ''))) {
          throw Object.assign(new Error('El agente de usuario debe ser de Firefox (Mozilla/5.0 (…) Gecko/… Firefox/…)'), { status: 400 });
        }
        out.userAgent.value = String(v.value).trim();
        break;
      case 'platform':
        if (!PLATFORMS[v.value]) throw Object.assign(new Error('Plataforma inválida'), { status: 400 });
        out.platform.value = v.value;
        break;
      case 'hardwareConcurrency':
        out.hardwareConcurrency.value = int(v.value, 1, 64, 8);
        break;
      case 'screen':
        out.screen.width = int(v.width, 640, 7680, 1920);
        out.screen.height = int(v.height, 480, 4320, 1080);
        break;
      case 'devicePixelRatio':
        out.devicePixelRatio.value = num(v.value, 0.5, 4, 1);
        break;
      case 'fonts':
        out.fonts.list = [...new Set((Array.isArray(v.list) ? v.list : String(v.list || '').split(/[\n,]/)).map((f) => f.trim()).filter(Boolean))].slice(0, 1000);
        if (!out.fonts.list.length) throw Object.assign(new Error('Escribe al menos una fuente'), { status: 400 });
        break;
      case 'webrtc':
        if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(String(v.publicIp || ''))) throw Object.assign(new Error('IP pública de WebRTC inválida'), { status: 400 });
        out.webrtc.publicIp = v.publicIp;
        break;
      case 'timezone':
        try {
          new Intl.DateTimeFormat('en', { timeZone: String(v.value) });
        } catch {
          throw Object.assign(new Error(`Zona horaria inválida: ${v.value}`), { status: 400 });
        }
        out.timezone.value = String(v.value);
        break;
      case 'language':
        if (!/^[a-z]{2,3}(-[A-Z]{2})?$/.test(String(v.value || ''))) throw Object.assign(new Error('Idioma inválido (ej. es-PE)'), { status: 400 });
        out.language.value = v.value;
        break;
      case 'geolocation':
        out.geolocation.latitude = num(v.latitude, -90, 90, 0);
        out.geolocation.longitude = num(v.longitude, -180, 180, 0);
        break;
      case 'doNotTrack':
        out.doNotTrack.value = v.value === '0' ? '0' : '1';
        break;
      case 'mediaDevices':
        out.mediaDevices.micros = int(v.micros, 0, 8, 1);
        out.mediaDevices.webcams = int(v.webcams, 0, 8, 1);
        out.mediaDevices.speakers = int(v.speakers, 0, 8, 1);
        break;
      case 'battery':
        out.battery.charging = Boolean(v.charging);
        out.battery.level = num(v.level, 0.01, 1, 1);
        break;
    }
  }
  return out;
}

const drop = (config, re) => {
  for (const k of Object.keys(config)) if (re.test(k)) delete config[k];
};

/**
 * Aplica los ajustes a la configuración de Camoufox y a las preferencias de Firefox.
 * Devuelve también opciones de lanzamiento (p. ej. bloquear WebRTC).
 */
export function applyAdvanced(config, prefs, advanced) {
  const a = advanced ? normalizeAdvanced(advanced) : DEFAULT_ADVANCED;
  const launch = {};

  if (a.userAgent.mode === 'version' && config['navigator.userAgent']) {
    // Misma huella, otra versión de Firefox: cambia rv: y Firefox/ en el agente de usuario.
    const v = `${a.userAgent.version}.0`;
    const ua = config['navigator.userAgent'].replace(/rv:[\d.]+/, `rv:${v}`).replace(/Firefox\/[\d.]+/, `Firefox/${v}`);
    config['navigator.userAgent'] = ua;
    config['headers.User-Agent'] = ua;
  }

  if (a.platform.mode === 'manual') {
    config['navigator.platform'] = a.platform.value;
    config['navigator.oscpu'] = PLATFORMS[a.platform.value];
  }

  if (a.userAgent.mode === 'manual') {
    config['navigator.userAgent'] = a.userAgent.value;
    config['headers.User-Agent'] = a.userAgent.value;
    const m = a.userAgent.value.match(/^Mozilla\/(5\.0 \(.+?\))/);
    if (m) config['navigator.appVersion'] = m[1].replace(/; rv:[\d.]+/, '');
  }

  if (a.hardwareConcurrency.mode === 'manual') config['navigator.hardwareConcurrency'] = a.hardwareConcurrency.value;
  else if (a.hardwareConcurrency.mode === 'real') delete config['navigator.hardwareConcurrency'];

  if (a.screen.mode === 'manual') {
    const { width, height } = a.screen;
    Object.assign(config, {
      'screen.width': width,
      'screen.height': height,
      'screen.availWidth': width,
      'screen.availHeight': height - 40,
      'screen.availTop': 0,
      'screen.availLeft': 0,
    });
  } else if (a.screen.mode === 'real') drop(config, /^screen\./);

  if (a.devicePixelRatio.mode === 'manual') config['window.devicePixelRatio'] = a.devicePixelRatio.value;
  else if (a.devicePixelRatio.mode === 'real') delete config['window.devicePixelRatio'];

  if (a.canvas.mode === 'real') drop(config, /^canvas:/);
  if (a.audio.mode === 'real') drop(config, /^audio:/);

  if (a.webgl.mode === 'real') drop(config, /^webGl2?:/);
  if (a.webgl.mode === 'off') {
    drop(config, /^webGl2?:/);
    prefs['webgl.disabled'] = true;
  }

  if (a.fonts.mode === 'manual') config.fonts = a.fonts.list;

  if (a.webrtc.mode === 'off') {
    drop(config, /^webrtc:/);
    prefs['media.peerconnection.enabled'] = false;
    launch.block_webrtc = true;
  } else if (a.webrtc.mode === 'real') drop(config, /^webrtc:/);
  else if (a.webrtc.mode === 'manual') config['webrtc:ipv4'] = a.webrtc.publicIp;

  if (a.timezone.mode === 'manual') config.timezone = a.timezone.value;
  else if (a.timezone.mode === 'real') delete config.timezone;

  if (a.language.mode === 'manual') {
    const [language, region] = a.language.value.split('-');
    config['locale:language'] = language;
    if (region) config['locale:region'] = region;
    config['navigator.language'] = a.language.value;
    config['navigator.languages'] = [a.language.value, language].filter((v, i, l) => l.indexOf(v) === i);
    config['headers.Accept-Language'] = `${a.language.value},${language};q=0.9`;
  }

  if (a.geolocation.mode === 'manual') {
    config['geolocation:latitude'] = a.geolocation.latitude;
    config['geolocation:longitude'] = a.geolocation.longitude;
    config['geolocation:accuracy'] = 30;
  } else if (a.geolocation.mode === 'off') {
    drop(config, /^geolocation:/);
    prefs['geo.enabled'] = false;
  }

  if (a.doNotTrack.mode === 'manual') {
    config['navigator.doNotTrack'] = a.doNotTrack.value;
    prefs['privacy.donottrackheader.enabled'] = a.doNotTrack.value === '1';
  }

  if (a.mediaDevices.mode === 'off') config['mediaDevices:enabled'] = false;
  else if (a.mediaDevices.mode === 'manual') {
    Object.assign(config, {
      'mediaDevices:enabled': true,
      'mediaDevices:micros': a.mediaDevices.micros,
      'mediaDevices:webcams': a.mediaDevices.webcams,
      'mediaDevices:speakers': a.mediaDevices.speakers,
    });
  }

  if (a.battery.mode === 'manual') {
    // Los tiempos de carga/descarga «infinitos» no caben en JSON: Camoufox los calcula solo.
    Object.assign(config, { 'battery:charging': a.battery.charging, 'battery:level': a.battery.level });
    delete config['battery:chargingTime'];
    delete config['battery:dischargingTime'];
  }

  return { config, prefs, launch, advanced: a };
}
