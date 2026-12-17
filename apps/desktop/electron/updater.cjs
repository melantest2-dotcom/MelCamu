// Actualización automática desde GitHub Releases (electron-updater).
//
// Flujo: revisa al abrir y cada 4 horas. Si hay una versión nueva, la descarga sola. Cuando está
// lista, pregunta si reiniciar. Si hay perfiles abiertos, no interrumpe: espera a que se cierren.
// La instalación conserva los datos: van en %APPDATA%\MelCamu7 y %APPDATA%\@melcamu\desktop,
// fuera de la carpeta del programa, y el instalador no los toca.
const { app, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const IDLE_RETRY_MS = 60 * 1000;
const FIRST_CHECK_MS = 10 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[actualización]', ...a);

/** Perfiles abiertos en este momento (0 si el agente no responde). */
async function openProfiles(agent) {
  if (!agent) return 0;
  try {
    const r = await fetch(`http://127.0.0.1:${agent.port}/running`, { headers: { 'x-api-key': agent.apiKey } });
    if (!r.ok) return 0;
    const list = await r.json();
    return Array.isArray(list) ? list.length : 0;
  } catch {
    return 0;
  }
}

/**
 * @param {{ getWindow: () => any, getAgent: () => ({port, apiKey}|null) }} deps
 */
function setupUpdates({ getWindow, getAgent }) {
  // En desarrollo (npm run desktop) no hay instalador que actualizar.
  if (!app.isPackaged) return;

  // Solo para probar: apunta a un servidor local en vez de GitHub.
  if (process.env.MELCAMU_UPDATE_URL) autoUpdater.setFeedURL({ provider: 'generic', url: process.env.MELCAMU_UPDATE_URL });

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false; // solo se instala cuando el usuario lo acepta
  autoUpdater.logger = { info: log, warn: log, error: log, debug: () => {} };

  let pending = null; // versión descargada, lista para instalar
  let asking = false;

  autoUpdater.on('checking-for-update', () => log('buscando versión nueva'));
  autoUpdater.on('update-available', (i) => log('hay versión nueva', i.version));
  autoUpdater.on('update-not-available', () => log('ya está en la última versión'));
  autoUpdater.on('error', (e) => log('error', e && e.message));
  autoUpdater.on('update-downloaded', (info) => {
    pending = info;
    offerInstall();
  });

  async function offerInstall() {
    if (!pending || asking) return;
    asking = true;
    // Espera a que no haya perfiles abiertos: cerrarlos a la fuerza podría perder sesiones.
    while (pending && (await openProfiles(getAgent())) > 0) await sleep(IDLE_RETRY_MS);
    if (!pending) {
      asking = false;
      return;
    }
    const win = getWindow();
    const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'info',
      buttons: ['Reiniciar y actualizar', 'Más tarde'],
      defaultId: 0,
      cancelId: 1,
      title: 'MelCamu7',
      message: `Hay una versión nueva de MelCamu7 (${pending.version}).`,
      detail: 'Tus perfiles, sesiones y configuración se conservan. La app se reinicia para instalarla.',
    });
    asking = false;
    if (r.response === 0) {
      pending = null;
      // Al salir, la app cierra el canal del agente y el agente cierra sus perfiles ordenadamente.
      autoUpdater.quitAndInstall(false, true);
    }
  }

  const check = () => autoUpdater.checkForUpdates().catch((e) => log('no se pudo revisar', e && e.message));
  setTimeout(check, FIRST_CHECK_MS);
  setInterval(check, CHECK_EVERY_MS);
}

module.exports = { setupUpdates };
