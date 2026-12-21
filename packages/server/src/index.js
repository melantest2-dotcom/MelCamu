import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { FsStorage } from './storage.js';
import { buildApp } from './app.js';

function parseTrustProxy(v) {
  if (!v || v === 'false') return false;
  if (v === 'true') return true;
  return /^\d+$/.test(v) ? Number(v) : v;
}

/**
 * Variables de entorno:
 *   DATABASE_URL   postgres://… en producción; por defecto PGlite en ./.data/db
 *   STORAGE_DIR    carpeta de bloques cifrados (por defecto ./.data/chunks)
 *   SERVER_SECRET  secreto del servidor (si falta, se genera y se guarda en ./.data/secret)
 *   PORT / HOST    por defecto 8787 en 127.0.0.1
 *   REQUIRE_OWNER_2FA  'false' para no exigir 2FA a los dueños (solo pruebas)
 *   TRUST_PROXY    'true' (o nº de saltos / lista de IP) solo si hay un proxy inverso de confianza delante;
 *                  por defecto no se fía de X-Forwarded-For (si no, cualquiera falsifica su IP y evita el límite de intentos)
 */
export async function startServer({
  dataDir = path.resolve(process.env.MELCAMU_SERVER_DATA || '.data'),
  databaseUrl = process.env.DATABASE_URL,
  port = Number(process.env.PORT) || 8787,
  host = process.env.HOST || '127.0.0.1',
  lockTtlSeconds,
  logger = false,
  requireOwner2fa = process.env.REQUIRE_OWNER_2FA !== 'false',
  trustProxy = parseTrustProxy(process.env.TRUST_PROXY),
} = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = await openDb(databaseUrl || path.join(dataDir, 'db'));
  const storage = new FsStorage(process.env.STORAGE_DIR || path.join(dataDir, 'chunks'));
  let serverSecret = process.env.SERVER_SECRET;
  if (!serverSecret) {
    const file = path.join(dataDir, 'secret');
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('base64url'), { mode: 0o600 });
    serverSecret = fs.readFileSync(file, 'utf8').trim();
  }
  const app = buildApp({ db, storage, serverSecret, lockTtlSeconds, logger, requireOwner2fa, trustProxy });
  await app.listen({ port, host });
  const address = app.server.address();
  return {
    url: `http://${host}:${address.port}`,
    app,
    db,
    close: async () => {
      await app.close();
      await db.close();
    },
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);
if (isMain) {
  const s = await startServer({ logger: true });
  console.log(`MelCamu7 Cloud en ${s.url}`);
}
