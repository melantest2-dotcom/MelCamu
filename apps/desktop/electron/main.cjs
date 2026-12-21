const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, screen } = require('electron');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');

// Instalado: el agente y su Node van en la carpeta de recursos (ver scripts/stage-agent.mjs).
// En desarrollo, el agente del repositorio y el Node del sistema.
const AGENT_ENTRY = app.isPackaged
  ? path.join(process.resourcesPath, 'agent', 'src', 'index.js')
  : path.resolve(__dirname, '../../../packages/agent/src/index.js');
const AGENT_NODE = app.isPackaged ? path.join(process.resourcesPath, 'node', process.platform === 'win32' ? 'node.exe' : 'node') : 'node';
const { setupUpdates } = require('./updater.cjs');
let agentProc = null;
let agentInfo = null;
let win = null;

/** Misma carpeta de datos que usa el agente (packages/agent/src/paths.js). */
function agentDataDir() {
  if (process.env.MELCAMU_DATA_DIR) return process.env.MELCAMU_DATA_DIR;
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'MelCamu7');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'MelCamu7');
  return path.join(os.homedir(), '.config', 'melcamu7');
}

/**
 * Clave del equipo que protege la clave privada de la nube. Se guarda cifrada por el sistema
 * operativo (DPAPI en Windows, Llavero en macOS) en `device-key.bin`; sin ese cifrado no se usa.
 */
function systemDeviceKey() {
  if (!safeStorage.isEncryptionAvailable()) return null;
  const dir = agentDataDir();
  const file = path.join(dir, 'device-key.bin');
  try {
    if (fs.existsSync(file)) return Buffer.from(safeStorage.decryptString(fs.readFileSync(file)), 'base64');
    const key = crypto.randomBytes(32);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, safeStorage.encryptString(key.toString('base64')));
    return key;
  } catch (e) {
    console.error('No se pudo usar el almacén seguro del sistema:', e.message);
    return null;
  }
}

/** Si ya hay un agente funcionando (por ejemplo, abierto con `npm run agent`), se reutiliza. */
async function findRunningAgent() {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(agentDataDir(), 'agent.json'), 'utf8'));
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, {
      headers: { 'x-api-key': info.apiKey },
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok && (await res.json()).name === 'MelCamu7 agent') return { port: info.port, apiKey: info.apiKey };
  } catch {
    /* no hay agente o no responde */
  }
  return null;
}

/**
 * Arranca el agente local (API + lanzador de perfiles) con el Node del sistema.
 * El agente usa módulos nativos compilados para Node, no para Electron; por eso corre aparte.
 * Pendiente para el instalador: empaquetar un Node propio junto a la app.
 */
async function startAgent() {
  const running = await findRunningAgent();
  if (running) {
    agentInfo = running;
    return running;
  }
  return new Promise((resolve, reject) => {
    const nodeBin = process.env.MELCAMU_NODE || AGENT_NODE;
    agentProc = spawn(nodeBin, [AGENT_ENTRY], {
      env: { ...process.env, MELCAMU_EXIT_ON_STDIN_END: '1', MELCAMU_KEY_FROM_STDIN: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    // Primera línea de la entrada estándar: la clave del equipo (o vacía si no hay almacén seguro).
    const key = systemDeviceKey();
    agentProc.stdin.write(JSON.stringify({ deviceKey: key ? key.toString('base64') : '' }) + '\n');
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('El agente no respondió a tiempo')), 30000);
    agentProc.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      process.stdout.write(chunk);
      const m = buffer.match(/MELCAMU_READY (\{.*\})/);
      if (m && !agentInfo) {
        clearTimeout(timer);
        agentInfo = JSON.parse(m[1]);
        resolve(agentInfo);
      }
    });
    agentProc.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
      process.stderr.write(chunk);
    });
    agentProc.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`No se pudo iniciar el agente con "${nodeBin}": ${e.message}`));
    });
    agentProc.on('exit', (code) => {
      clearTimeout(timer);
      if (!agentInfo) {
        const tail = buffer.trim().split(/\r?\n/).slice(-6).join('\n');
        reject(
          new Error(
            `El agente terminó al arrancar (código ${code}).\n\n${tail}\n\n` +
              'Si el puerto 50325 está ocupado por otro programa, ciérralo y vuelve a intentar.',
          ),
        );
      } else if (win && !win.isDestroyed()) win.webContents.send('agent:exit', code);
    });
  });
}

/**
 * Envía al agente el área útil de la pantalla principal, con la escala de Windows ya aplicada.
 * Así las ventanas de los perfiles caben en la pantalla aunque la escala sea 125 % o 150 %.
 */
async function reportScreen() {
  if (!agentInfo) return;
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  try {
    await fetch(`http://127.0.0.1:${agentInfo.port}/screen`, {
      method: 'POST',
      headers: { 'x-api-key': agentInfo.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ width, height }),
    });
  } catch {
    /* el agente se reintenta al próximo cambio; mientras, usa su propia medida */
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    title: 'MelCamu7',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Sin la barra «File / Edit / View / Window» de Electron. En macOS el menú de la app se queda: ahí
  // viven Salir y los atajos de copiar y pegar.
  if (process.platform !== 'darwin') win.removeMenu();
  // Los enlaces externos se abren en el navegador del sistema, nunca dentro de la app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // La ventana nunca navega fuera de la app (ni por un enlace ni por una redirección).
  win.webContents.on('will-navigate', (e, url) => {
    const dev = process.env.VITE_DEV_URL;
    if (url.startsWith('file://') || (dev && url.startsWith(dev))) return;
    e.preventDefault();
  });
  // Sin permisos de cámara, micrófono, ubicación ni notificaciones para la interfaz.
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  if (process.env.VITE_DEV_URL) win.loadURL(process.env.VITE_DEV_URL);
  else win.loadFile(path.join(__dirname, '../dist/index.html'));
}

ipcMain.handle('agent:info', () => agentInfo);

ipcMain.handle('file:save', async (_e, { defaultPath, content }) => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, content, 'utf8');
  return filePath;
});

ipcMain.handle('file:open', async (_e, { filters } = {}) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (canceled || !filePaths[0]) return null;
  const stat = fs.statSync(filePaths[0]);
  if (stat.size > 20 * 1024 * 1024) throw new Error('Archivo demasiado grande (máximo 20 MB)');
  return { name: path.basename(filePaths[0]), content: fs.readFileSync(filePaths[0], 'utf8') };
});

ipcMain.handle('file:openBinary', async (_e, { filters } = {}) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (canceled || !filePaths[0]) return null;
  const stat = fs.statSync(filePaths[0]);
  if (stat.size > 50 * 1024 * 1024) throw new Error('Archivo demasiado grande (máximo 50 MB)');
  return { name: path.basename(filePaths[0]), base64: fs.readFileSync(filePaths[0]).toString('base64') };
});

// Solo la ruta elegida: el archivo lo escribe o lee el agente por partes (las copias pesan GB).
ipcMain.handle('file:savePath', async (_e, { defaultPath, filters } = {}) => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath, filters });
  return canceled || !filePath ? null : filePath;
});
ipcMain.handle('file:openPath', async (_e, { filters } = {}) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  return canceled || !filePaths[0] ? null : filePaths[0];
});

// Carpeta de Electron (preferencias de la interfaz, caché): siempre la misma, aunque cambie el nombre
// del programa, para que una actualización no borre idioma ni espacio elegidos.
app.setPath('userData', path.join(app.getPath('appData'), '@melcamu', 'desktop'));
// Otra carpeta de datos (MELCAMU_DATA_DIR) es otra instalación: su propia copia de la app.
if (process.env.MELCAMU_DATA_DIR) app.setPath('userData', path.join(process.env.MELCAMU_DATA_DIR, 'electron'));

// Una sola copia de la app: un segundo doble clic trae al frente la ventana abierta.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  try {
    await startAgent();
  } catch (e) {
    dialog.showErrorBox('MelCamu7', e.message);
    app.quit();
    return;
  }
  createWindow();
  reportScreen();
  screen.on('display-metrics-changed', reportScreen);
  setupUpdates({ getWindow: () => win, getAgent: () => agentInfo });
});

app.on('window-all-closed', () => app.quit());

app.on('will-quit', () => {
  // Al cerrar el canal de entrada, el agente cierra los perfiles abiertos y termina.
  if (agentProc && !agentProc.killed) agentProc.stdin.end();
});
