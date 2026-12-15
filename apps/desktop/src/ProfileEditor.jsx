import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useI18n } from './i18n.js';
import { Modal, useAction, useToast } from './ui.jsx';

const COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#8e4ec6', '#d6409f', '#8b8d98'];
const CORES = [2, 4, 6, 8, 10, 12, 16, 20, 24, 32];
const SCREENS = ['1280x720', '1280x800', '1366x768', '1440x900', '1536x864', '1600x900', '1600x1200', '1680x1050', '1920x1080', '1920x1200', '2560x1080', '2560x1440', '2560x1600'];
const FIREFOX_VERSIONS = [152, 151, 150, 149, 148, 147, 146, 145, 144, 140, 128, 115];
const PLATFORM_OF = { windows: 'Win32', macos: 'MacIntel', linux: 'Linux x86_64' };
const TIMEZONES = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['America/Lima', 'America/Bogota', 'America/Mexico_City', 'America/Sao_Paulo', 'Europe/Madrid', 'UTC'];
  }
})();

const DEFAULTS = {
  userAgent: { mode: 'auto', value: '', version: 152 },
  platform: { mode: 'auto', value: 'Win32' },
  hardwareConcurrency: { mode: 'auto', value: 8 },
  screen: { mode: 'auto', width: 1920, height: 1080 },
  devicePixelRatio: { mode: 'auto', value: 1 },
  canvas: { mode: 'auto' },
  audio: { mode: 'auto' },
  webgl: { mode: 'auto' },
  fonts: { mode: 'auto', list: [] },
  webrtc: { mode: 'auto', publicIp: '' },
  timezone: { mode: 'auto', value: 'America/Lima' },
  language: { mode: 'auto', value: 'es-PE' },
  geolocation: { mode: 'auto', latitude: -12.0464, longitude: -77.0428 },
  doNotTrack: { mode: 'auto', value: '1' },
  mediaDevices: { mode: 'auto', micros: 1, webcams: 1, speakers: 1 },
  battery: { mode: 'auto', charging: true, level: 1 },
};

/** Textos del editor (español e inglés). */
const TX = {
  es: {
    tabs: { details: 'Detalles', proxy: 'Proxy', privacy: 'Privacidad y red', navigator: 'Navegador y Navigator', hardware: 'Hardware', extras: 'Cookies', other: 'Otros' },
    purpose: 'Uso del perfil', purposeDesc: 'Se elige al crear el perfil y se puede cambiar después. Se aplica la próxima vez que lo abras.',
    purposeOpts: {
      general: ['General', 'Navegación normal, con el bloqueador uBlock Origin y sin marcadores.'],
      facebook: ['Facebook Ads', 'Sin bloqueador. Marcadores: Facebook, BM, CP, Fans, Pagos y Calidad.'],
      instagram: ['Instagram', 'Sin bloqueador. Marcadores: Instagram, Mensajes, Business Suite, CP y Calidad.'],
      tiktok: ['TikTok', 'Sin bloqueador. Marcadores: TikTok, TikTok Studio, TikTok Ads, Business Center y TikTok Shop.'],
      youtube: ['YouTube', 'Con bloqueador. Marcadores: YouTube, YouTube Studio, Gmail y Google Drive.'],
      x: ['X (Twitter)', 'Con bloqueador. Marcadores: X, Mensajes, Notificaciones y X Ads.'],
    },
    bookmarks: 'Barra de marcadores', bookmarksDesc: 'Sale debajo del buscador. Al elegir un uso se llena con sus sitios; aquí puedes cambiar nombres, quitar o añadir cualquier sitio web.',
    bmTitle: 'Nombre', bmUrl: 'Dirección (ej. tiktok.com)', bmAdd: '+ Añadir sitio', bmEmpty: 'Sin marcadores.', bmRemove: 'Quitar',
    name: 'Nombre', os: 'Sistema operativo', color: 'Color', colorDesc: 'Se ve en la tabla y en el marco de la ventana del perfil.', folder: 'Carpeta', noFolder: 'Sin carpeta', tags: 'Etiquetas', tagsDesc: 'Separadas por coma. Salen junto al nombre en la lista (ej. Personal, Cliente A).', notes: 'Notas', notesDesc: 'Por ejemplo, qué cuenta vive en este perfil y sus datos de recuperación.',
    osOpts: {
      windows: ['Windows', 'El sistema más común en computadoras. Si tu equipo es Windows, es la opción más difícil de detectar.'],
      macos: ['macOS', 'Mac con Apple Silicon. En un equipo Windows algunos detectores notan que es simulado (fuentes y gráficos).'],
      linux: ['Linux', 'Poco común en usuarios normales: úsalo solo si lo necesitas.'],
    },
    osChange: 'Al guardar se generará una huella nueva (pantalla, GPU y fuentes) para este sistema.',
    osWarn: 'Tu equipo es {host}. Este sistema se nota simulado: faltan sus fuentes propias y Pixelscan marca «Masking». Para cuentas importantes usa {host}.',
    recommended: 'Recomendado: es el sistema de tu equipo',
    osChangeConfirm: 'Cambiar el sistema operativo genera una huella nueva (otra pantalla, GPU y fuentes). ¿Continuar?',
    proxy: 'Conexión',
    proxyOpts: {
      none: ['Sin proxy', 'El perfil usa la IP real de este equipo.'],
      keep: ['Mantener el proxy actual', ''],
      saved: ['Usar un proxy guardado', 'Elige uno de la lista de Proxies.'],
      manual: ['Escribir un proxy', 'Pega el proxy en cualquier formato común. Al guardar queda también en la lista de Proxies.'],
    },
    proxyType: 'Tipo', proxyAddress: 'Proxy', proxyFormats: 'host:puerto · host:puerto:usuario:clave · tipo://usuario:clave@host:puerto', test: 'Probar proxy', noSaved: 'No hay proxies guardados.',
    webrtc: 'WebRTC',
    webrtcOpts: {
      auto: ['Reemplazar con la IP del proxy', 'Recomendado. Los sitios ven por WebRTC la misma IP pública que por la conexión.'],
      manual: ['Usar una IP pública concreta', 'Escribe la IP que debe mostrar WebRTC.'],
      real: ['Mostrar la IP real', 'No recomendado con proxy: revela la IP de tu conexión.'],
      off: ['Desactivar WebRTC', 'Sin WebRTC. Algunos sitios lo notan y las videollamadas no funcionan.'],
    },
    timezone: 'Zona horaria', tzAuto: 'Establecer la zona horaria según la IP', tzAutoDesc: 'Se calcula al abrir el perfil a partir de la IP de salida.',
    tzOpts: { real: ['Usar la de este equipo', ''], manual: ['Elegir zona horaria', ''] },
    language: 'Idioma', langAuto: 'Establecer el idioma según la IP', langAutoDesc: 'Idioma del navegador y de los encabezados según el país de la IP.', langManual: 'Idioma (ej. es-PE, en-US)',
    geo: 'Geolocalización',
    geoOpts: {
      auto: ['Según la IP', 'Coordenadas aproximadas de la IP de salida.'],
      manual: ['Coordenadas concretas', 'Latitud y longitud que verán los sitios que pidan tu ubicación.'],
      off: ['Bloquear', 'Los sitios no pueden pedir la ubicación.'],
    },
    lat: 'Latitud', lon: 'Longitud',
    dnt: 'Do Not Track',
    dntOpts: { auto: ['Sin señal', 'Como la mayoría de usuarios.'], on: ['Enviar «no rastrear» (1)', ''], off: ['Enviar «permitir» (0)', ''] },
    ua: 'User Agent',
    uaOpts: {
      auto: ['Coincidir con el núcleo del navegador', 'Usa la versión real del motor (Firefox 152). Es la opción más coherente y la recomendada.'],
      version: ['Usar una versión específica de Firefox', 'Fija el perfil a una versión exacta. Una versión antigua no coincide con las funciones del motor y algunos sitios pueden notarlo.'],
      manual: ['Personalizado', 'Escribe el agente de usuario completo. Debe ser de Firefox.'],
    },
    navigator: 'Navigator', resolution: 'Resolución', resAuto: 'De la huella', resReal: 'La real de este equipo', resCustom: 'Personalizada', width: 'Ancho', height: 'Alto',
    platform: 'Plataforma', platformAuto: 'Según el sistema', platformWarn: 'No coincide con el sistema operativo del perfil.', dpr: 'Escala (devicePixelRatio)', dprAuto: 'De la huella', dprReal: 'La real',
    cpu: 'Procesador', cpuOpts: { auto: ['Según la huella', ''], real: ['El de este equipo', ''], manual: ['Elegir cantidad de núcleos', ''] }, cores: 'núcleos',
    memory: 'Memoria', memoryNote: 'Firefox no informa la memoria a los sitios: navigator.deviceMemory solo existe en Chrome. Mostrarla delataría el perfil, por eso no se simula.',
    webgl: 'WebGL',
    webglOpts: {
      auto: ['Según la huella', 'GPU elegida al crear el perfil según el uso real de Firefox.'],
      pick: ['Elegir GPU', 'Fabricante y modelo coherentes con el sistema operativo.'],
      real: ['Real', 'La GPU de este equipo, sin falsificar.'],
      off: ['Desactivar WebGL', 'Algunos sitios lo notan y los mapas o juegos 3D no funcionan.'],
    },
    canvas: 'Canvas', audio: 'Audio',
    noiseOpts: { auto: ['Ruido', 'Cada perfil tiene su propio ruido: los sitios ven huellas distintas.'], real: ['Real', 'Sin ruido: la huella es la de este equipo.'] },
    fonts: 'Fuentes', fontsOpts: { auto: ['Reales del equipo, distintas por perfil', 'Muestra las fuentes instaladas y oculta unas pocas poco comunes, distintas en cada perfil. Ocultar muchas fuentes lo detectan sitios como Pixelscan.'], manual: ['Lista personalizada', 'Una fuente por línea. Si ocultas fuentes que el sistema tiene, puede detectarse.'] }, fontsOf: 'fuentes de',
    media: 'Dispositivos multimedia', mediaOpts: { auto: ['Según la huella', ''], manual: ['Elegir cantidades', ''], off: ['Ninguno', 'Sin micrófonos, cámaras ni altavoces.'] },
    micros: 'Micrófonos', webcams: 'Cámaras', speakers: 'Altavoces',
    battery: 'Batería', batteryOpts: { auto: ['Según la huella', ''], manual: ['Elegir estado', ''] }, charging: 'Cargando', level: 'Nivel',
    extensions: 'Extensiones', extensionsDesc: 'Marca las que usará este perfil. Se aplican la próxima vez que lo abras.', builtIn: 'bloqueador incluido en Camoufox; apágalo en perfiles de anuncios, rompe el Administrador de anuncios y el Píxel', noExtensions: 'Añade más (Cookie-Editor, Authenticator, AdGuard…) en la sección Extensiones del menú.', allProfiles: 'en todos los perfiles',
    cookies: 'Cookies', cookiesDesc: 'JSON (extensiones tipo EditThisCookie o Playwright) o Netscape (cookies.txt). Si el perfil está cerrado se abre un momento sin ventana.', cookiesNew: 'Guarda el perfil primero para importar o exportar cookies.',
    importCookies: 'Importar cookies', exportJson: 'Exportar JSON', exportNetscape: 'Exportar Netscape', imported: '{n} cookies importadas',
    startUrls: 'Sitios de inicio', startUrlsDesc: 'Uno por línea. Se abren cada vez que inicias el perfil.',
    current: 'Actual', fromFp: 'De la huella', realValue: 'Valor real de este equipo', footer: 'Los cambios de huella se aplican la próxima vez que abras el perfil.',
  },
  en: {
    tabs: { details: 'Details', proxy: 'Proxy', privacy: 'Privacy & network', navigator: 'Browser & Navigator', hardware: 'Hardware', extras: 'Cookies', other: 'Other' },
    purpose: 'Profile use', purposeDesc: 'Chosen when creating the profile; you can change it later. Applies the next time you open it.',
    purposeOpts: {
      general: ['General', 'Normal browsing, with the uBlock Origin blocker and no bookmarks.'],
      facebook: ['Facebook Ads', 'No blocker. Bookmarks: Facebook, BM, Ads Manager, Pages, Payments and Quality.'],
      instagram: ['Instagram', 'No blocker. Bookmarks: Instagram, Messages, Business Suite, Ads Manager and Quality.'],
      tiktok: ['TikTok', 'No blocker. Bookmarks: TikTok, TikTok Studio, TikTok Ads, Business Center and TikTok Shop.'],
      youtube: ['YouTube', 'With blocker. Bookmarks: YouTube, YouTube Studio, Gmail and Google Drive.'],
      x: ['X (Twitter)', 'With blocker. Bookmarks: X, Messages, Notifications and X Ads.'],
    },
    bookmarks: 'Bookmarks bar', bookmarksDesc: 'Shown under the address bar. Picking a use fills it with its sites; here you can rename, remove or add any website.',
    bmTitle: 'Name', bmUrl: 'Address (e.g. tiktok.com)', bmAdd: '+ Add site', bmEmpty: 'No bookmarks.', bmRemove: 'Remove',
    name: 'Name', os: 'Operating system', color: 'Color', colorDesc: 'Shown in the table and on the profile window frame.', folder: 'Folder', noFolder: 'No folder', tags: 'Tags', tagsDesc: 'Comma separated. Shown next to the name in the list (e.g. Personal, Client A).', notes: 'Notes', notesDesc: 'For example, which account lives here and its recovery data.',
    osOpts: {
      windows: ['Windows', 'The most common desktop OS. The safest choice for ad accounts.'],
      macos: ['macOS', 'Apple Silicon Mac. Apple GPU and Mac fonts.'],
      linux: ['Linux', 'Rare among regular users: use it only if you need it.'],
    },
    osChange: 'Saving generates a new fingerprint (screen, GPU and fonts) for this OS.',
    osWarn: 'Your computer runs {host}. This OS looks simulated: its own fonts are missing and Pixelscan flags "Masking". For important accounts use {host}.',
    recommended: 'Recommended: it is your computer\'s OS',
    osChangeConfirm: 'Changing the OS generates a new fingerprint (other screen, GPU and fonts). Continue?',
    proxy: 'Connection',
    proxyOpts: {
      none: ['No proxy', 'The profile uses this computer\'s real IP.'],
      keep: ['Keep current proxy', ''],
      saved: ['Use a saved proxy', 'Pick one from the Proxies list.'],
      manual: ['Type a proxy', 'Paste it in any common format. It is also added to the Proxies list.'],
    },
    proxyType: 'Type', proxyAddress: 'Proxy', proxyFormats: 'host:port · host:port:user:pass · type://user:pass@host:port', test: 'Test proxy', noSaved: 'No saved proxies.',
    webrtc: 'WebRTC',
    webrtcOpts: {
      auto: ['Replace with the proxy IP', 'Recommended. Sites see the same public IP through WebRTC as through the connection.'],
      manual: ['Use a specific public IP', 'Type the IP WebRTC should show.'],
      real: ['Show the real IP', 'Not recommended with a proxy: it reveals your connection\'s IP.'],
      off: ['Disable WebRTC', 'No WebRTC. Some sites notice and video calls do not work.'],
    },
    timezone: 'Time zone', tzAuto: 'Set the time zone from the IP', tzAutoDesc: 'Worked out from the exit IP when the profile opens.',
    tzOpts: { real: ['Use this computer\'s', ''], manual: ['Pick a time zone', ''] },
    language: 'Language', langAuto: 'Set the language from the IP', langAutoDesc: 'Browser and header language from the IP\'s country.', langManual: 'Language (e.g. en-US)',
    geo: 'Geolocation',
    geoOpts: {
      auto: ['From the IP', 'Approximate coordinates of the exit IP.'],
      manual: ['Specific coordinates', 'Latitude and longitude sites see when they ask for your location.'],
      off: ['Block', 'Sites cannot ask for the location.'],
    },
    lat: 'Latitude', lon: 'Longitude',
    dnt: 'Do Not Track',
    dntOpts: { auto: ['No signal', 'Like most users.'], on: ['Send "do not track" (1)', ''], off: ['Send "allow" (0)', ''] },
    ua: 'User Agent',
    uaOpts: {
      auto: ['Match the browser core', 'Uses the engine\'s real version (Firefox 152). The most consistent and recommended option.'],
      version: ['Use a specific Firefox version', 'Pins the profile to an exact version. An old version does not match the engine\'s features and some sites may notice.'],
      manual: ['Custom', 'Type the full user agent. It must be Firefox.'],
    },
    navigator: 'Navigator', resolution: 'Resolution', resAuto: 'From the fingerprint', resReal: 'This computer\'s real one', resCustom: 'Custom', width: 'Width', height: 'Height',
    platform: 'Platform', platformAuto: 'From the OS', platformWarn: 'Does not match the profile\'s OS.', dpr: 'Scale (devicePixelRatio)', dprAuto: 'From the fingerprint', dprReal: 'Real',
    cpu: 'CPU', cpuOpts: { auto: ['From the fingerprint', ''], real: ['This computer\'s', ''], manual: ['Pick the number of cores', ''] }, cores: 'cores',
    memory: 'Memory', memoryNote: 'Firefox does not report memory to sites: navigator.deviceMemory only exists in Chrome. Showing it would expose the profile, so it is not faked.',
    webgl: 'WebGL',
    webglOpts: {
      auto: ['From the fingerprint', 'GPU picked at creation from real Firefox usage.'],
      pick: ['Pick a GPU', 'Vendor and model consistent with the OS.'],
      real: ['Real', 'This computer\'s GPU, not faked.'],
      off: ['Disable WebGL', 'Some sites notice and 3D maps or games stop working.'],
    },
    canvas: 'Canvas', audio: 'Audio',
    noiseOpts: { auto: ['Noise', 'Each profile has its own noise: sites see different fingerprints.'], real: ['Real', 'No noise: this computer\'s fingerprint.'] },
    fonts: 'Fonts', fontsOpts: { auto: ['Real fonts, different per profile', 'Shows the installed fonts and hides a few uncommon ones, different per profile. Hiding many fonts is detected by sites like Pixelscan.'], manual: ['Custom list', 'One per line. Hiding fonts the system has may be detected.'] }, fontsOf: 'fonts of',
    media: 'Media devices', mediaOpts: { auto: ['From the fingerprint', ''], manual: ['Pick amounts', ''], off: ['None', 'No microphones, cameras or speakers.'] },
    micros: 'Microphones', webcams: 'Cameras', speakers: 'Speakers',
    battery: 'Battery', batteryOpts: { auto: ['From the fingerprint', ''], manual: ['Pick state', ''] }, charging: 'Charging', level: 'Level',
    extensions: 'Extensions', extensionsDesc: 'Tick the ones this profile uses. Applied the next time you open it.', builtIn: 'blocker that ships with Camoufox; turn it off for ad profiles, it breaks Ads Manager and the Pixel', noExtensions: 'Add more (Cookie-Editor, Authenticator, AdGuard…) in the Extensions section of the menu.', allProfiles: 'in every profile',
    cookies: 'Cookies', cookiesDesc: 'JSON (EditThisCookie-style extensions or Playwright) or Netscape (cookies.txt). If the profile is closed it opens briefly without a window.', cookiesNew: 'Save the profile first to import or export cookies.',
    importCookies: 'Import cookies', exportJson: 'Export JSON', exportNetscape: 'Export Netscape', imported: '{n} cookies imported',
    startUrls: 'Start pages', startUrlsDesc: 'One per line. They open every time you start the profile.',
    current: 'Current', fromFp: 'From the fingerprint', realValue: 'This computer\'s real value', footer: 'Fingerprint changes apply the next time you open the profile.',
  },
};

/** Editor del perfil al estilo de los navegadores antidetect: pestañas por tema y opciones explicadas. */
export function ProfileForm({ profile, folders, proxies, extensions = [], workspaceId, defaultFolderId, onClose, onSaved }) {
  const { t, lang } = useI18n();
  const x = TX[lang] || TX.es;
  const run = useAction();
  const toast = useToast();
  const editing = Boolean(profile);
  const [tab, setTab] = useState('details');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: profile?.name || '',
    purpose: profile?.purpose || 'general',
    bookmarks: (profile?.bookmarks || []).map((b) => ({ ...b })),
    adblock: profile?.adblock ?? true,
    color: profile?.color || COLORS[0],
    folderId: profile?.folderId ?? defaultFolderId ?? '',
    tags: (profile?.tags || []).join(', '),
    notes: profile?.notes || '',
    startUrls: (profile?.startUrls || []).join('\n'),
    extensionIds: profile?.extensionIds || [],
  });
  const [proxyMode, setProxyMode] = useState(profile?.proxyId ? 'saved' : profile?.proxy ? 'keep' : 'none');
  const [proxyId, setProxyId] = useState(profile?.proxyId || proxies[0]?.id || '');
  const [proxyText, setProxyText] = useState('');
  const [proxyType, setProxyType] = useState('http');
  const [proxyTest, setProxyTest] = useState(null);
  const [os, setOs] = useState(profile?.os || 'windows');
  const [adv, setAdv] = useState(() => {
    const a = structuredClone(DEFAULTS);
    for (const [k, v] of Object.entries(profile?.advanced || {})) a[k] = { ...a[k], ...v };
    return a;
  });
  const [details, setDetails] = useState(null);
  const [gpus, setGpus] = useState([]);
  const [gpu, setGpu] = useState('');
  const [hostOs, setHostOs] = useState(null);
  const [osTouched, setOsTouched] = useState(false);

  const [presets, setPresets] = useState(null);
  useEffect(() => {
    if (editing) api.fingerprintDetails(profile.id).then(setDetails).catch(() => {});
    api.presets().then(setPresets).catch(() => {});
  }, []);
  /** Elegir un uso copia sus marcadores y su ajuste de bloqueador (luego se pueden editar). */
  const choosePurpose = (v) =>
    setForm((f) => ({
      ...f,
      purpose: v,
      ...(presets?.[v] ? { bookmarks: presets[v].bookmarks.map((b) => ({ ...b })), adblock: presets[v].adblock } : {}),
    }));
  const setBookmark = (i, patch) => setForm((f) => ({ ...f, bookmarks: f.bookmarks.map((b, j) => (j === i ? { ...b, ...patch } : b)) }));
  useEffect(() => {
    api
      .fingerprintOptions(os)
      .then((r) => {
        setGpus(r.gpus);
        setHostOs(r.hostOs);
        // Perfil nuevo: por defecto, el mismo sistema que el equipo (el único que no se detecta).
        if (!editing && !osTouched && r.hostOs && r.hostOs !== os) setOs(r.hostOs);
      })
      .catch(() => setGpus([]));
    if (os !== profile?.os) setGpu('');
  }, [os]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setA = (key, patch) => setAdv((a) => ({ ...a, [key]: { ...a[key], ...patch } }));

  const save = async () => {
    if (editing && os !== profile.os && !confirm(x.osChangeConfirm)) return;
    setBusy(true);
    const fontsList = Array.isArray(adv.fonts.list) ? adv.fonts.list : String(adv.fonts.list).split(/[\n,]/);
    const body = { ...form, bookmarks: form.bookmarks.filter((b) => b.url.trim()), folderId: form.folderId || null, advanced: { ...adv, fonts: { ...adv.fonts, list: fontsList } } };
    if (proxyMode === 'none') body.proxyId = null;
    if (proxyMode === 'saved') body.proxyId = proxyId || null;
    if (proxyMode === 'manual') Object.assign(body, { proxyText, proxyType });
    if (!editing || os !== profile.os) body.os = os;
    if (gpu && adv.webgl.mode !== 'off') {
      const [vendor, renderer] = gpu.split('|');
      body.webgl = { vendor, renderer };
    }
    if (!editing && workspaceId) body.workspaceId = workspaceId;
    const saved = await run(() => (editing ? api.updateProfile(profile.id, body) : api.createProfile(body)));
    setBusy(false);
    if (saved) onSaved(saved);
  };

  const testProxy = async () => {
    setProxyTest({ loading: true });
    setProxyTest((await run(() => api.testProxy(proxyText, proxyType))) || null);
  };
  const exportCookies = async (format) => {
    const r = await run(() => api.exportCookies(profile.id, format));
    if (!r) return;
    const file = await run(() => window.melcamu.saveFile(`${profile.name}-cookies.${format === 'netscape' ? 'txt' : 'json'}`, r.data));
    if (file) toast(file, 'ok');
  };
  const importCookies = async () => {
    const file = await run(() => window.melcamu.openFile([{ name: 'Cookies', extensions: ['json', 'txt'] }]));
    if (!file) return;
    const r = await run(() => api.importCookies(profile.id, file.content));
    if (r) toast(x.imported.replace('{n}', r.imported), 'ok');
  };

  const opts = (map, keys = Object.keys(map)) => keys.map((k) => ({ value: k, title: map[k][0], desc: map[k][1] }));
  const resValue = adv.screen.mode === 'manual' ? (SCREENS.includes(`${adv.screen.width}x${adv.screen.height}`) ? `${adv.screen.width}x${adv.screen.height}` : 'custom') : adv.screen.mode;
  const platformNow = adv.platform.mode === 'manual' ? adv.platform.value : PLATFORM_OF[os];
  const webglChoice = adv.webgl.mode === 'off' ? 'off' : adv.webgl.mode === 'real' ? 'real' : gpu ? 'pick' : 'auto';
  const fontsText = Array.isArray(adv.fonts.list) ? adv.fonts.list.join('\n') : adv.fonts.list;

  return (
    <Modal
      title={editing ? `${t('form.editTitle')} · ${profile.name}` : t('form.newTitle')}
      onClose={onClose}
      xl
      footer={
        <>
          <span className="muted small footer-note">{x.footer}</span>
          <button className="btn" onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !form.name.trim() || (proxyMode === 'manual' && !proxyText.trim())}>
            {busy ? '…' : editing ? t('action.save') : t('action.create')}
          </button>
        </>
      }
    >
      <div className="pe-tabs" role="tablist">
        {Object.entries(x.tabs).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      <div className="pe-body">
        {tab === 'details' && (
          <>
            <Section label={x.name}>
              <input autoFocus value={form.name} onChange={set('name')} maxLength={120} />
            </Section>
            <Section label={x.purpose} desc={x.purposeDesc}>
              <Cards value={form.purpose} onChange={choosePurpose} options={opts(x.purposeOpts)} />
            </Section>
            <Section label={x.bookmarks} desc={x.bookmarksDesc}>
              <div className="bm-list">
                {form.bookmarks.length === 0 && <p className="muted small">{x.bmEmpty}</p>}
                {form.bookmarks.map((b, i) => (
                  <div key={i} className="bm-row">
                    <input value={b.title} onChange={(e) => setBookmark(i, { title: e.target.value })} placeholder={x.bmTitle} aria-label={x.bmTitle} maxLength={60} />
                    <input className="mono" value={b.url} onChange={(e) => setBookmark(i, { url: e.target.value })} placeholder={x.bmUrl} aria-label={x.bmUrl} />
                    <button type="button" className="icon-btn" title={x.bmRemove} aria-label={`${x.bmRemove} ${b.title}`} onClick={() => setForm((f) => ({ ...f, bookmarks: f.bookmarks.filter((_, j) => j !== i) }))}>
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div>
                <button type="button" className="btn" onClick={() => setForm((f) => ({ ...f, bookmarks: [...f.bookmarks, { title: '', url: '' }] }))}>
                  {x.bmAdd}
                </button>
              </div>
            </Section>
            <Section label={x.extensions} desc={x.extensionsDesc}>
              <div className="check-list ext-pick">
                <label className="check">
                  <input type="checkbox" checked={form.adblock} onChange={(e) => setForm((f) => ({ ...f, adblock: e.target.checked }))} />
                  <span>
                    uBlock Origin <span className="muted small">· {x.builtIn}</span>
                  </span>
                </label>
                {extensions.map((e) => (
                  <label key={e.id} className="check">
                    <input
                      type="checkbox"
                      checked={e.allProfiles || form.extensionIds.includes(e.id)}
                      disabled={e.allProfiles}
                      onChange={() =>
                        setForm((f) => ({
                          ...f,
                          extensionIds: f.extensionIds.includes(e.id) ? f.extensionIds.filter((i) => i !== e.id) : [...f.extensionIds, e.id],
                        }))
                      }
                    />
                    <span>
                      {e.name} <span className="muted small">{e.version}</span>
                      {e.allProfiles && <span className="muted small"> · {x.allProfiles}</span>}
                    </span>
                  </label>
                ))}
              </div>
              {extensions.length === 0 && <p className="muted small">{x.noExtensions}</p>}
            </Section>
            <Section label={x.os}>
              <Cards
                value={os}
                onChange={(v) => {
                  setOsTouched(true);
                  setOs(v);
                }}
                options={opts(x.osOpts).map((o) => ({
                  ...o,
                  badge: hostOs && o.value === hostOs ? x.recommended : null,
                  warn: hostOs && o.value !== hostOs ? x.osWarn.replaceAll('{host}', x.osOpts[hostOs][0]) : null,
                }))}
              />
              {editing && os !== profile.os && <p className="warn-text small">{x.osChange}</p>}
            </Section>
            <Section label={x.color} desc={x.colorDesc}>
              <div className="swatches">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`swatch ${form.color === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => setForm((f) => ({ ...f, color: c }))}
                    aria-label={c}
                  />
                ))}
              </div>
            </Section>
            <Section label={x.folder}>
              <select value={form.folderId || ''} onChange={set('folderId')}>
                <option value="">{x.noFolder}</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </Section>
            <Section label={x.tags} desc={x.tagsDesc}>
              <input value={form.tags} onChange={set('tags')} placeholder="ads, cliente-a" />
            </Section>
            <Section label={x.notes} desc={x.notesDesc}>
              <textarea rows={4} value={form.notes} onChange={set('notes')} />
            </Section>
          </>
        )}

        {tab === 'proxy' && (
          <Section label={x.proxy}>
            <Choice value={proxyMode} onChange={setProxyMode} options={opts(x.proxyOpts, profile?.proxy ? ['none', 'keep', 'saved', 'manual'] : ['none', 'saved', 'manual'])} />
            {proxyMode === 'keep' && (
              <p className="mono small muted">
                {profile.proxy.type}://{profile.proxy.username ? `${profile.proxy.username}@` : ''}
                {profile.proxy.host}:{profile.proxy.port}
              </p>
            )}
            {proxyMode === 'saved' &&
              (proxies.length ? (
                <Float label={x.proxyAddress}>
                  <select value={proxyId} onChange={(e) => setProxyId(e.target.value)}>
                    {proxies.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label ? `${p.label} · ` : ''}
                        {p.type}://{p.host}:{p.port}
                        {p.status?.country ? ` · ${p.status.country}` : ''}
                      </option>
                    ))}
                  </select>
                </Float>
              ) : (
                <p className="help">{x.noSaved}</p>
              ))}
            {proxyMode === 'manual' && (
              <div className="pe-stack">
                <div className="pe-pair">
                  <Float label={x.proxyType}>
                    <select value={proxyType} onChange={(e) => setProxyType(e.target.value)}>
                      <option value="http">HTTP</option>
                      <option value="https">HTTPS</option>
                      <option value="socks5">SOCKS5</option>
                    </select>
                  </Float>
                  <Float label={x.proxyAddress}>
                    <input className="mono" value={proxyText} onChange={(e) => setProxyText(e.target.value)} placeholder="host:puerto:usuario:clave" />
                  </Float>
                </div>
                <span className="muted small mono">{x.proxyFormats}</span>
                <div className="row">
                  <button type="button" className="btn" disabled={!proxyText.trim() || proxyTest?.loading} onClick={testProxy}>
                    {proxyTest?.loading ? '…' : x.test}
                  </button>
                  {proxyTest && !proxyTest.loading && (
                    <span className={proxyTest.ok ? 'ok-text' : 'warn-text'}>
                      {proxyTest.ok
                        ? `✓ ${proxyTest.ip}${proxyTest.country ? ` · ${proxyTest.country}` : ''}${proxyTest.timezone ? ` · ${proxyTest.timezone}` : ''} · ${proxyTest.latencyMs} ms`
                        : `✗ ${proxyTest.error}`}
                    </span>
                  )}
                </div>
              </div>
            )}
          </Section>
        )}

        {tab === 'privacy' && (
          <>
            <Section label={x.webrtc}>
              <Choice value={adv.webrtc.mode} onChange={(m) => setA('webrtc', { mode: m })} options={opts(x.webrtcOpts)} />
              {adv.webrtc.mode === 'manual' && (
                <Float label="IP">
                  <input className="mono" placeholder="203.0.113.10" value={adv.webrtc.publicIp} onChange={(e) => setA('webrtc', { publicIp: e.target.value })} />
                </Float>
              )}
            </Section>
            <Section label={x.timezone}>
              <Toggle
                checked={adv.timezone.mode === 'auto'}
                onChange={(on) => setA('timezone', { mode: on ? 'auto' : 'manual' })}
                title={x.tzAuto}
                desc={x.tzAutoDesc}
              />
              {adv.timezone.mode !== 'auto' && (
                <>
                  <Choice value={adv.timezone.mode} onChange={(m) => setA('timezone', { mode: m })} options={opts(x.tzOpts)} />
                  {adv.timezone.mode === 'manual' && (
                    <Float label={x.timezone}>
                      <select value={adv.timezone.value} onChange={(e) => setA('timezone', { value: e.target.value })}>
                        {TIMEZONES.map((z) => (
                          <option key={z}>{z}</option>
                        ))}
                      </select>
                    </Float>
                  )}
                </>
              )}
            </Section>
            <Section label={x.language}>
              <Toggle checked={adv.language.mode === 'auto'} onChange={(on) => setA('language', { mode: on ? 'auto' : 'manual' })} title={x.langAuto} desc={x.langAutoDesc} />
              {adv.language.mode === 'manual' && (
                <Float label={x.langManual}>
                  <input value={adv.language.value} onChange={(e) => setA('language', { value: e.target.value })} placeholder="es-PE" />
                </Float>
              )}
            </Section>
            <Section label={x.geo}>
              <Choice value={adv.geolocation.mode} onChange={(m) => setA('geolocation', { mode: m })} options={opts(x.geoOpts)} />
              {adv.geolocation.mode === 'manual' && (
                <div className="pe-pair">
                  <Float label={x.lat}>
                    <input type="number" step="0.0001" value={adv.geolocation.latitude} onChange={(e) => setA('geolocation', { latitude: e.target.value })} />
                  </Float>
                  <Float label={x.lon}>
                    <input type="number" step="0.0001" value={adv.geolocation.longitude} onChange={(e) => setA('geolocation', { longitude: e.target.value })} />
                  </Float>
                </div>
              )}
            </Section>
            <Section label={x.dnt}>
              <Choice
                value={adv.doNotTrack.mode === 'auto' ? 'auto' : adv.doNotTrack.value === '1' ? 'on' : 'off'}
                onChange={(v) => setA('doNotTrack', v === 'auto' ? { mode: 'auto' } : { mode: 'manual', value: v === 'on' ? '1' : '0' })}
                options={opts(x.dntOpts)}
              />
            </Section>
          </>
        )}

        {tab === 'navigator' && (
          <>
            <Section label={x.ua}>
              <Choice
                value={adv.userAgent.mode}
                onChange={(m) => setA('userAgent', { mode: m, value: adv.userAgent.value || details?.userAgent || '' })}
                options={opts(x.uaOpts)}
              />
              {adv.userAgent.mode === 'auto' && details?.userAgent && <p className="mono small muted">{details.userAgent}</p>}
              {adv.userAgent.mode === 'version' && (
                <Float label="Firefox">
                  <select value={adv.userAgent.version} onChange={(e) => setA('userAgent', { version: Number(e.target.value) })}>
                    {FIREFOX_VERSIONS.map((v) => (
                      <option key={v} value={v}>
                        Firefox {v}
                      </option>
                    ))}
                  </select>
                </Float>
              )}
              {adv.userAgent.mode === 'manual' && (
                <Float label="User-Agent">
                  <textarea rows={2} className="mono" value={adv.userAgent.value} onChange={(e) => setA('userAgent', { value: e.target.value })} />
                </Float>
              )}
            </Section>
            <Section label={x.navigator}>
              <div className="pe-stack">
                <Float label={x.resolution}>
                  <select
                    value={resValue}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === 'auto' || v === 'real') setA('screen', { mode: v });
                      else if (v === 'custom') setA('screen', { mode: 'manual' });
                      else {
                        const [w, h] = v.split('x').map(Number);
                        setA('screen', { mode: 'manual', width: w, height: h });
                      }
                    }}
                  >
                    <option value="auto">
                      {x.resAuto}
                      {details?.screen ? ` (${details.screen})` : ''}
                    </option>
                    <option value="real">{x.resReal}</option>
                    {SCREENS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                    <option value="custom">{x.resCustom}</option>
                  </select>
                </Float>
                {adv.screen.mode === 'manual' && (
                  <div className="pe-pair with-x">
                    <Float label={x.width}>
                      <input type="number" value={adv.screen.width} onChange={(e) => setA('screen', { width: Number(e.target.value) })} />
                    </Float>
                    <span>×</span>
                    <Float label={x.height}>
                      <input type="number" value={adv.screen.height} onChange={(e) => setA('screen', { height: Number(e.target.value) })} />
                    </Float>
                  </div>
                )}
                <Float label={x.platform}>
                  <select
                    value={adv.platform.mode === 'auto' ? 'auto' : adv.platform.value}
                    onChange={(e) => setA('platform', e.target.value === 'auto' ? { mode: 'auto' } : { mode: 'manual', value: e.target.value })}
                  >
                    <option value="auto">
                      {x.platformAuto} ({PLATFORM_OF[os]})
                    </option>
                    <option value="Win32">Win32</option>
                    <option value="MacIntel">MacIntel</option>
                    <option value="Linux x86_64">Linux x86_64</option>
                  </select>
                </Float>
                {platformNow !== PLATFORM_OF[os] && <span className="warn-text small">{x.platformWarn}</span>}
                <Float label={x.dpr}>
                  <select
                    value={adv.devicePixelRatio.mode === 'manual' ? String(adv.devicePixelRatio.value) : adv.devicePixelRatio.mode}
                    onChange={(e) => {
                      const v = e.target.value;
                      setA('devicePixelRatio', v === 'auto' || v === 'real' ? { mode: v } : { mode: 'manual', value: Number(v) });
                    }}
                  >
                    <option value="auto">{x.dprAuto}</option>
                    <option value="real">{x.dprReal}</option>
                    {['1', '1.25', '1.5', '2'].map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Float>
              </div>
            </Section>
          </>
        )}

        {tab === 'hardware' && (
          <>
            <Section label={x.cpu}>
              <Choice value={adv.hardwareConcurrency.mode} onChange={(m) => setA('hardwareConcurrency', { mode: m })} options={opts(x.cpuOpts)} />
              {adv.hardwareConcurrency.mode === 'auto' && details?.cpuCores && (
                <p className="small muted">
                  {details.cpuCores} {x.cores}
                </p>
              )}
              {adv.hardwareConcurrency.mode === 'manual' && (
                <Float label={x.cpu}>
                  <select value={adv.hardwareConcurrency.value} onChange={(e) => setA('hardwareConcurrency', { value: Number(e.target.value) })}>
                    {CORES.map((c) => (
                      <option key={c} value={c}>
                        {c} {x.cores}
                      </option>
                    ))}
                  </select>
                </Float>
              )}
            </Section>
            <Section label={x.memory}>
              <p className="small muted">{x.memoryNote}</p>
            </Section>
            <Section label={x.webgl}>
              <Choice
                value={webglChoice}
                onChange={(v) => {
                  setA('webgl', { mode: v === 'off' || v === 'real' ? v : 'auto' });
                  if (v === 'pick' && !gpu && gpus[0]) setGpu(`${gpus[0].vendor}|${gpus[0].renderer}`);
                  if (v === 'auto') setGpu('');
                }}
                options={opts(x.webglOpts)}
              />
              {webglChoice === 'auto' && details?.webglRenderer && os === profile?.os && <p className="mono small muted">{details.webglRenderer}</p>}
              {webglChoice === 'pick' && (
                <Float label="GPU">
                  <select value={gpu} onChange={(e) => setGpu(e.target.value)}>
                    {gpus.map((g) => (
                      <option key={`${g.vendor}|${g.renderer}`} value={`${g.vendor}|${g.renderer}`}>
                        {g.renderer} · {g.share}%
                      </option>
                    ))}
                  </select>
                </Float>
              )}
            </Section>
            <Section label={x.canvas}>
              <Choice value={adv.canvas.mode} onChange={(m) => setA('canvas', { mode: m })} options={opts(x.noiseOpts)} inline />
            </Section>
            <Section label={x.audio}>
              <Choice value={adv.audio.mode} onChange={(m) => setA('audio', { mode: m })} options={opts(x.noiseOpts)} inline />
            </Section>
            <Section label={x.fonts}>
              <Choice
                value={adv.fonts.mode}
                onChange={(m) => setA('fonts', { mode: m, list: adv.fonts.list?.length ? adv.fonts.list : details?.fontList || [] })}
                options={opts(x.fontsOpts)}
              />

              {adv.fonts.mode === 'manual' && <textarea rows={6} className="mono" value={fontsText} onChange={(e) => setA('fonts', { list: e.target.value })} />}
            </Section>
            <Section label={x.media}>
              <Choice value={adv.mediaDevices.mode} onChange={(m) => setA('mediaDevices', { mode: m })} options={opts(x.mediaOpts)} />
              {adv.mediaDevices.mode === 'manual' && (
                <div className="pe-pair three">
                  {['micros', 'webcams', 'speakers'].map((k) => (
                    <Float key={k} label={x[k]}>
                      <input type="number" min="0" max="8" value={adv.mediaDevices[k]} onChange={(e) => setA('mediaDevices', { [k]: Number(e.target.value) })} />
                    </Float>
                  ))}
                </div>
              )}
            </Section>
            <Section label={x.battery}>
              <Choice value={adv.battery.mode} onChange={(m) => setA('battery', { mode: m })} options={opts(x.batteryOpts)} />
              {adv.battery.mode === 'manual' && (
                <div className="pe-pair">
                  <Toggle checked={adv.battery.charging} onChange={(on) => setA('battery', { charging: on })} title={x.charging} />
                  <Float label={`${x.level} (%)`}>
                    <input type="number" min="1" max="100" value={Math.round(adv.battery.level * 100)} onChange={(e) => setA('battery', { level: Number(e.target.value) / 100 })} />
                  </Float>
                </div>
              )}
            </Section>
          </>
        )}

        {tab === 'extras' && (
          <>
            <Section label={x.cookies} desc={x.cookiesDesc}>
              {editing ? (
                <div className="row wrap">
                  <button className="btn" onClick={importCookies}>
                    {x.importCookies}
                  </button>
                  <button className="btn" onClick={() => exportCookies('json')}>
                    {x.exportJson}
                  </button>
                  <button className="btn" onClick={() => exportCookies('netscape')}>
                    {x.exportNetscape}
                  </button>
                </div>
              ) : (
                <p className="help">{x.cookiesNew}</p>
              )}
            </Section>
          </>
        )}

        {tab === 'other' && (
          <Section label={x.startUrls} desc={x.startUrlsDesc}>
            <textarea rows={5} value={form.startUrls} onChange={set('startUrls')} placeholder="https://www.google.com" />
          </Section>
        )}
      </div>
    </Modal>
  );
}

function Section({ label, desc, children }) {
  return (
    <div className="pe-section">
      <div className="pe-label">
        <span>{label}</span>
        {desc && <span className="pe-desc">{desc}</span>}
      </div>
      <div className="pe-control">{children}</div>
    </div>
  );
}

/** Opciones excluyentes con título y descripción (como un antidetect). */
function Choice({ value, onChange, options, inline }) {
  return (
    <div className={`pe-choice ${inline ? 'inline' : ''}`} role="radiogroup">
      {options.map((o) => (
        <label key={o.value} className={`pe-option ${value === o.value ? 'active' : ''}`}>
          <input type="radio" checked={value === o.value} onChange={() => onChange(o.value)} />
          <span>
            <span className="pe-option-title">{o.title}</span>
            {o.desc && <span className="pe-option-desc">{o.desc}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

/** Tarjetas grandes para elegir (sistema operativo). */
function Cards({ value, onChange, options }) {
  return (
    <div className="pe-cards">
      {options.map((o) => (
        <button key={o.value} type="button" className={`pe-card ${value === o.value ? 'active' : ''}`} onClick={() => onChange(o.value)}>
          <span className="pe-option-title">{o.title}</span>
          {o.badge && <span className="pe-badge-ok">{o.badge}</span>}
          <span className="pe-option-desc">{o.desc}</span>
          {o.warn && <span className="pe-card-warn">⚠ {o.warn}</span>}
        </button>
      ))}
    </div>
  );
}

function Toggle({ checked, onChange, title, desc }) {
  return (
    <label className="pe-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="pe-switch" aria-hidden="true" />
      <span>
        <span className="pe-option-title">{title}</span>
        {desc && <span className="pe-option-desc">{desc}</span>}
      </span>
    </label>
  );
}

/** Campo con la etiqueta dentro del borde, como en la referencia. */
function Float({ label, children }) {
  return (
    <label className="pe-float">
      <span>{label}</span>
      {children}
    </label>
  );
}
