import { ensureBrowser } from './browser-install.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { Launcher } from './launcher.js';
import { Service } from './service.js';
import { createApi } from './api.js';
import { Cloud } from './cloud/index.js';
import { dbFile, agentInfoFile, dataDir } from './paths.js';
import { storeKeys } from './secrets.js';

export const DEFAULT_PORT = 50325;

/** Devuelve la clave de API guardada o crea una nueva la primera vez. */
function loadApiKey() {
  if (process.env.MELCAMU_API_KEY) return process.env.MELCAMU_API_KEY;
  try {
    const info = JSON.parse(fs.readFileSync(agentInfoFile(), 'utf8'));
    if (info.apiKey) return info.apiKey;
  } catch {
    /* primera vez */
  }
  return crypto.randomBytes(24).toString('base64url');
}

/**
 * La app de escritorio entrega la clave del equipo (del almacén seguro del sistema) como primera
 * línea de la entrada estándar: {"deviceKey":"<base64>"}. Así no queda en disco ni en variables de entorno.
 */
function readDeviceKeyFromStdin(timeoutMs = 5000) {
  return new Promise((resolve) => {
    let buf = '';
    const done = (key) => {
      clearTimeout(timer);
      process.stdin.off('data', onData);
      process.stdin.pause();
      resolve(key);
    };
    const onData = (chunk) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      try {
        const key = Buffer.from(JSON.parse(buf.slice(0, nl)).deviceKey || '', 'base64');
        done(key.length === 32 ? key : null);
      } catch {
        done(null);
      }
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', onData);
    process.stdin.resume();
  });
}

export async function startAgent({ port = Number(process.env.MELCAMU_PORT) || DEFAULT_PORT, deviceKey = null } = {}) {
  const store = new Store(dbFile(), { keys: storeKeys(deviceKey) });
  const launcher = new Launcher(store);
  const cloud = new Cloud(store, { deviceKey });
  const service = new Service(store, launcher, cloud);
  await service.purgeExpiredTrash();

  const apiKey = loadApiKey();
  const server = createApi(service, { apiKey });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actualPort = server.address().port;
  // Camoufox: si falta, se descarga ahora, sin bloquear la app (la interfaz muestra su estado).
  ensureBrowser().catch((e) => console.error('[navegador] no se pudo instalar:', e.message));
  fs.writeFileSync(agentInfoFile(), JSON.stringify({ port: actualPort, apiKey, pid: process.pid }, null, 2), {
    mode: 0o600,
  });

  const stop = async () => {
    await launcher.stopAll();
    await new Promise((r) => server.close(r));
  };
  return { port: actualPort, apiKey, store, launcher, service, cloud, server, stop };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);
if (isMain) {
  const deviceKey = process.env.MELCAMU_KEY_FROM_STDIN ? await readDeviceKeyFromStdin() : null;
  const agent = await startAgent({ deviceKey });
  console.log(`MelCamu7 agent escuchando en http://127.0.0.1:${agent.port}`);
  console.log(`Datos: ${dataDir()}`);
  // Línea que lee la app de escritorio para saber que el agente está listo.
  console.log(`MELCAMU_READY ${JSON.stringify({ port: agent.port, apiKey: agent.apiKey })}`);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await agent.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // Si la app de escritorio cierra el canal de entrada, el agente también se cierra.
  if (process.env.MELCAMU_EXIT_ON_STDIN_END) {
    process.stdin.on('end', shutdown);
    process.stdin.resume();
  }
}
