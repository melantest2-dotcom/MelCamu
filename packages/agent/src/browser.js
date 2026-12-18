import fs from 'node:fs';
import AdmZip from 'adm-zip';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

let workArea;
let reported = null;

/**
 * Zona útil de la pantalla principal, en píxeles «de la app» (los mismos que usa Electron, con la
 * escala de Windows ya aplicada). La app la envía al agente; si no llega, se mide con PowerShell,
 * que no tiene en cuenta la escala y puede dar un tamaño mayor del real.
 */
export function setReportedWorkArea({ width, height }) {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!(w >= 300 && w <= 10000 && h >= 300 && h <= 10000)) throw new Error('Tamaño de pantalla no válido');
  reported = { width: w, height: h };
  return reported;
}

/** Zona útil de la pantalla real (sin barra de tareas). Solo Windows por ahora; si no, null. */
export function realWorkArea() {
  if (reported) return reported;
  if (workArea !== undefined) return workArea;
  workArea = null;
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'powershell',
        ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea | Select-Object Width,Height | ConvertTo-Json -Compress'],
        { timeout: 10000, windowsHide: true },
      ).toString();
      const { Width, Height } = JSON.parse(out);
      if (Width > 0 && Height > 0) workArea = { width: Width, height: Height };
    } catch {
      /* sin dato: la ventana usa el tamaño que elija el navegador */
    }
  }
  return workArea;
}

/**
 * Tamaño máximo de la ventana: debe caber en la pantalla real (si no, queda fuera de la vista) y en
 * la pantalla de la huella (si no, la ventana sería más grande que la pantalla simulada).
 */
export function windowLimit(config) {
  const real = realWorkArea();
  const fw = config?.['screen.availWidth'] || config?.['screen.width'];
  const fh = config?.['screen.availHeight'] || config?.['screen.height'];
  const w = Math.min(real?.width ?? Infinity, fw ?? Infinity);
  const h = Math.min(real?.height ?? Infinity, fh ?? Infinity);
  return Number.isFinite(w) && Number.isFinite(h) ? { width: Math.floor(w), height: Math.floor(h) } : null;
}

/**
 * Camoufox viene preparado para automatización: interfaz compacta (sin botones de pestañas),
 * buscador falso que envía todo a 127.0.0.1 y gestor de contraseñas apagado. MelCamu7 lo usa
 * personas, así que se deja como un Firefox normal. Nada de esto cambia lo que ven los sitios web.
 */

const MARK = '.melcamu-ui';
const VERSION = '7';

/** Ajusta una sola vez la instalación de Camoufox (se guarda copia de lo original). */
export function ensureNormalBrowserUi(executablePath) {
  const dir = path.dirname(executablePath);
  const mark = path.join(dir, MARK);
  if (fs.existsSync(mark) && fs.readFileSync(mark, 'utf8').trim() === VERSION) return false;

  // 1) Interfaz: sin el estilo compacto, la ventana se ve como Firefox (pestañas, +, cerrar).
  const css = path.join(dir, 'chrome.css');
  if (fs.existsSync(css)) {
    if (!fs.existsSync(`${css}.camoufox`)) fs.copyFileSync(css, `${css}.camoufox`);
    fs.writeFileSync(css, '/* MelCamu7: interfaz estándar de Firefox */\n');
  }

  // 2) Políticas: buscadores reales, contraseñas y barra de marcadores en pestañas nuevas.
  const polFile = path.join(dir, 'distribution', 'policies.json');
  if (fs.existsSync(polFile)) {
    if (!fs.existsSync(`${polFile}.camoufox`)) fs.copyFileSync(polFile, `${polFile}.camoufox`);
    const pol = JSON.parse(fs.readFileSync(polFile, 'utf8'));
    const p = pol.policies || (pol.policies = {});
    p.SearchEngines = { Default: 'Google' };
    p.PasswordManagerEnabled = true;
    p.OfferToSaveLogins = true;
    p.DisableFormHistory = false;
    p.DisplayBookmarksToolbar = 'newtab';
    p.NoDefaultBookmarks = true;
    if (p.Extensions?.Uninstall) {
      p.Extensions.Uninstall = p.Extensions.Uninstall.filter((id) => !/@search\.mozilla\.org$/.test(id));
    }
    fs.writeFileSync(polFile, JSON.stringify(pol, null, 2));
  }

  // 3) Ventana de cada perfil: camoufox.cfg carga su userChrome.css (ver ensureWindowScript).
  ensureWindowScript(executablePath);

  // 4) Buscadores: Camoufox reemplaza la lista real de buscadores por una falsa («none@mozilla.org»)
  //    con un formato viejo que el selector de Firefox 152 rechaza: el servicio de búsqueda no arranca
  //    y la barra de direcciones no busca. Se desactiva ese atajo para usar la lista real incluida.
  try {
    enableRealSearchEngines(path.join(dir, 'omni.ja'));
  } catch (e) {
    // Archivo en uso por una ventana abierta: se reintenta en la próxima apertura.
    console.warn(`No se pudo ajustar los buscadores todavía: ${e.message}`);
    return false;
  }

  fs.writeFileSync(mark, VERSION);
  return true;
}

const CFG_MARK = '// MELCAMU7-WINDOW';

/**
 * Código de arranque (autoconfig) que se añade a camoufox.cfg. Camoufox no carga el userChrome.css
 * del perfil, así que se aplica aquí a cada ventana del navegador (solo a la interfaz, nunca a las
 * páginas web). Se usa camoufox.cfg y no omni.ja porque Firefox solo lo lee al arrancar: se puede
 * reescribir con perfiles abiertos, mientras que omni.ja queda bloqueado por cada ventana abierta.
 */
const WINDOW_SCRIPT = `
${CFG_MARK}
try {
  const { classes: Cc, interfaces: Ci } = Components;
  const io = Cc["@mozilla.org/network/io-service;1"].getService(Ci.nsIIOService);
  const dirs = Cc["@mozilla.org/file/directory_service;1"].getService(Ci.nsIProperties);
  Cc["@mozilla.org/observer-service;1"].getService(Ci.nsIObserverService).addObserver({ observe(win) {
    try {
      const css = dirs.get("ProfD", Ci.nsIFile);
      css.append("chrome");
      css.append("userChrome.css");
      if (css.exists()) win.windowUtils.loadSheetUsingURIString(io.newFileURI(css).spec, win.windowUtils.AUTHOR_SHEET);
    } catch (e) { Components.utils.reportError(e); }
    // Marcadores en su propia fila, debajo del buscador (Camoufox los deja en la barra del buscador).
    const bookmarksRow = () => {
      try {
        const d = win.document;
        const pb = d.getElementById("personal-bookmarks");
        const row = d.getElementById("PersonalToolbar");
        if (!pb || !row || row.contains(pb)) return;
        try { win.CustomizableUI.addWidgetToArea("personal-bookmarks", "PersonalToolbar"); } catch (e) {}
        if (!row.contains(pb)) row.insertBefore(pb, row.firstChild);
        try { win.PlacesToolbarHelper.init(); } catch (e) {}
        try { win.setToolbarVisibility(row, "always", false, false); } catch (e) {}
      } catch (e) { Components.utils.reportError(e); }
    };
    bookmarksRow();
    win.setTimeout(bookmarksRow, 1500);
  } }, "browser-delayed-startup-finished");
} catch (e) {}
`;

/** Devuelve camoufox.cfg con el código de ventana al final (sin duplicarlo). */
export function withWindowScript(cfg) {
  const i = cfg.indexOf(`\n${CFG_MARK}`);
  return (i >= 0 ? cfg.slice(0, i) : cfg.replace(/\s*$/, '\n')) + WINDOW_SCRIPT;
}

/**
 * Deja camoufox.cfg con el código de ventana. Se comprueba en cada apertura (es barato) para que
 * nada lo deje sin él: otra versión del agente, una reinstalación o una actualización de Camoufox.
 * Guarda una copia del original como camoufox.cfg.camoufox.
 */
export function ensureWindowScript(executablePath) {
  const cfg = path.join(path.dirname(executablePath), 'camoufox.cfg');
  if (!fs.existsSync(cfg)) return false;
  const current = fs.readFileSync(cfg, 'utf8');
  const wanted = withWindowScript(current);
  if (current === wanted) return false;
  if (!fs.existsSync(`${cfg}.camoufox`)) fs.writeFileSync(`${cfg}.camoufox`, current);
  fs.writeFileSync(cfg, wanted);
  return true;
}

const SELECTOR = 'moz-src/toolkit/components/search/SearchEngineSelector.sys.mjs';
const FAKE_CONFIG = /(async #getConfiguration\(firstTime = true\) \{\s*)if \(true\) \{/;

/** Desactiva en omni.ja el atajo de Camoufox que devuelve una lista falsa de buscadores. */
export function enableRealSearchEngines(omniPath) {
  if (!fs.existsSync(omniPath)) return false;
  const zip = new AdmZip(omniPath);
  const entry = zip.getEntry(SELECTOR);
  if (!entry) return false;
  const src = entry.getData().toString('utf8');
  if (!FAKE_CONFIG.test(src)) return false; // ya corregido o versión distinta
  if (!fs.existsSync(`${omniPath}.camoufox`)) fs.copyFileSync(omniPath, `${omniPath}.camoufox`);
  zip.updateFile(SELECTOR, Buffer.from(src.replace(FAKE_CONFIG, '$1if (false) {'), 'utf8'));
  const tmp = `${omniPath}.tmp`;
  zip.writeZip(tmp);
  fs.renameSync(tmp, omniPath);
  return true;
}

/** Preferencias de cada ventana: barra de direcciones útil, página de inicio y restaurar pestañas. */
export const NORMAL_UI_PREFS = {
  'browser.urlbar.suggest.searches': true,
  'browser.urlbar.suggest.history': true,
  'browser.urlbar.suggest.bookmark': true,
  'browser.urlbar.suggest.openpage': true,
  'browser.urlbar.suggest.engines': true,
  'browser.urlbar.suggest.topsites': true,
  'browser.urlbar.maxRichResults': 10,
  'browser.urlbar.autoFill': true,
  'browser.search.suggest.enabled': true,
  'browser.newtabpage.enabled': true,
  'browser.newtabpage.activity-stream.showSearch': true,
  'browser.newtabpage.activity-stream.feeds.topsites': true,
  'browser.startup.homepage': 'about:home',
  'browser.startup.page': 3, // reabre las pestañas de la última vez
  'browser.sessionstore.resume_from_crash': true,
  'browser.sessionstore.max_tabs_undo': 10,
  'browser.tabs.closeWindowWithLastTab': true,
  'browser.toolbars.bookmarks.visibility': 'newtab',
  // Camoufox deja vacío el servidor de configuración remota; sin él Firefox no carga la lista de
  // buscadores y la barra de direcciones no busca nada. Este es el valor de cualquier Firefox normal.
  'services.settings.server': 'https://firefox.settings.services.mozilla.com/v1',
  'keyword.enabled': true,
};

/** Claves de tamaño y posición de ventana: se usa la ventana real para que no queden franjas. */
export const WINDOW_KEYS = /^window\.(screenX|screenY|innerWidth|innerHeight|outerWidth|outerHeight)$/;

/** Lee y reescribe la configuración que Camoufox recibe por variables de entorno. */
export function rewriteCamouConfig(env, edit) {
  const keys = Object.keys(env).filter((k) => /^CAMOU_CONFIG_\d+$/.test(k));
  const sorted = keys.sort((a, b) => Number(a.split('_')[2]) - Number(b.split('_')[2]));
  const config = edit(JSON.parse(sorted.map((k) => env[k]).join('')));
  for (const k of keys) delete env[k];
  const str = JSON.stringify(config);
  const size = process.platform === 'win32' ? 2047 : 32767;
  for (let i = 0; i < str.length; i += size) env[`CAMOU_CONFIG_${i / size + 1}`] = str.slice(i, i + size);
  return env;
}
