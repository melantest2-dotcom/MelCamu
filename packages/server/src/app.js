import crypto from 'node:crypto';
import { promisify } from 'node:util';
import Fastify from 'fastify';
import { newTotpSecret, verifyTotp, otpauthUri, newRecoveryCodes } from './totp.js';

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;
const LOCK_TTL_S = 60;
const MAX_CHUNK = 8 * 1024 * 1024;
const KEEP_VERSIONS = 3;
const CHUNK_ID = /^[0-9a-f]{64}$/;
const uuid = () => crypto.randomUUID();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.statusCode = status;
    this.extra = extra;
  }
}
const fail = (status, message, extra) => {
  throw new HttpError(status, message, extra);
};

/**
 * API de MelCamu7 Cloud. El servidor guarda cuentas, permisos y datos CIFRADOS: nunca recibe la
 * contraseña ni las claves. Ver docs en README («Nube»).
 */
export function buildApp({ db, storage, serverSecret, logger = false, lockTtlSeconds = LOCK_TTL_S, requireOwner2fa = true, trustProxy = false }) {
  if (!serverSecret || serverSecret.length < 16) throw new Error('serverSecret debe tener al menos 16 caracteres');
  const app = Fastify({ logger, bodyLimit: 2 * 1024 * 1024, trustProxy });

  // Cabeceras de seguridad en todas las respuestas (es una API: nunca debe mostrarse como página ni guardarse en caché).
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.headers({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'cache-control': 'no-store',
    });
    return payload;
  });

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_CHUNK + 1024 }, (_req, body, done) =>
    done(null, body),
  );

  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode || 500;
    if (status >= 500) req.log.error(err);
    reply.code(status).send({ error: status >= 500 ? 'Error interno' : err.message, ...(err.extra || {}) });
  });

  // ---------- utilidades ----------

  // Secretos TOTP cifrados en reposo con una clave derivada del secreto del servidor.
  const totpKey = Buffer.from(crypto.hkdfSync('sha256', serverSecret, Buffer.alloc(0), Buffer.from('melcamu7/totp'), 32));
  const sealTotp = (secret) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', totpKey, iv);
    const ct = Buffer.concat([c.update(secret, 'utf8'), c.final(), c.getAuthTag()]);
    return JSON.stringify({ iv: iv.toString('base64'), ct: ct.toString('base64') });
  };
  const openTotp = (box) => {
    const raw = Buffer.from(box.ct, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', totpKey, Buffer.from(box.iv, 'base64'));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString('utf8');
  };

  /** Comprueba un código TOTP o de recuperación y lo consume para que no se reutilice. */
  async function checkSecondFactor(u, code) {
    const c = String(code || '').trim().toLowerCase();
    if (/^\d{6}$/.test(c.replace(/\s/g, ''))) {
      const counter = verifyTotp(openTotp(u.totp_secret), c, { lastCounter: Number(u.totp_last_counter) });
      if (counter === null) return false;
      const r = await one('UPDATE users SET totp_last_counter = $2 WHERE id = $1 AND totp_last_counter < $2 RETURNING id', [u.id, counter]);
      return Boolean(r);
    }
    const hash = sha256(c);
    const codes = u.recovery_codes || [];
    if (!codes.includes(hash)) return false;
    await db.query('UPDATE users SET recovery_codes = $2 WHERE id = $1', [u.id, JSON.stringify(codes.filter((h) => h !== hash))]);
    return true;
  }

  const q = async (sql, params) => (await db.query(sql, params)).rows;
  const one = async (sql, params) => (await q(sql, params))[0];

  const log = (wsId, userId, action, { profileId = null, ip = null, details = null } = {}) =>
    db.query('INSERT INTO activity (workspace_id, user_id, action, profile_id, ip, details) VALUES ($1,$2,$3,$4,$5,$6)', [
      wsId,
      userId,
      action,
      profileId,
      ip,
      details ? JSON.stringify(details) : null,
    ]);

  async function hashAuth(authHash, salt = crypto.randomBytes(16).toString('base64')) {
    const key = await scrypt(String(authHash), Buffer.from(salt, 'base64'), 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    return `scrypt$${salt}$${key.toString('base64')}`;
  }
  async function verifyAuth(authHash, stored) {
    const [, salt, expected] = stored.split('$');
    const got = (await hashAuth(authHash, salt)).split('$')[2];
    return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  }

  // Límite de intentos (en memoria; suficiente para una instancia). Ventana de 15 minutos.
  const WINDOW_MS = 15 * 60 * 1000;
  const MAX_TRACKED = 10_000;
  const attempts = new Map();
  const recent = (key) => {
    const now = Date.now();
    const a = (attempts.get(key) || []).filter((t) => now - t < WINDOW_MS);
    if (a.length) attempts.set(key, a);
    else attempts.delete(key);
    return a;
  };
  const tooMany = (key, max = 10) => recent(key).length >= max;
  const noteAttempt = (key) => {
    const a = recent(key);
    a.push(Date.now());
    attempts.set(key, a);
    // Sin esto, un atacante con correos distintos haría crecer el mapa sin fin.
    if (attempts.size > MAX_TRACKED) {
      for (const k of attempts.keys()) recent(k);
      for (const k of attempts.keys()) {
        if (attempts.size <= MAX_TRACKED / 2) break;
        attempts.delete(k);
      }
    }
  };

  async function newSession(userId, deviceName) {
    const token = crypto.randomBytes(32).toString('base64url');
    await db.query(
      `INSERT INTO sessions (token_hash, user_id, device_name, expires_at) VALUES ($1,$2,$3, now() + interval '${SESSION_DAYS} days')`,
      [sha256(token), userId, String(deviceName || '').slice(0, 100)],
    );
    return token;
  }

  const publicUser = (u) => ({
    id: u.id,
    email: u.email,
    twoFactorEnabled: Boolean(u.totp_enabled),
    recoveryCodesLeft: (u.recovery_codes || []).length,
    publicKey: u.public_key,
    encryptedPrivateKey: u.encrypted_private_key,
    kdfSalt: u.kdf_salt,
    kdfParams: u.kdf_params,
  });

  // ---------- autenticación ----------

  app.decorateRequest('user', null);
  app.addHook('preHandler', async (req) => {
    if (req.routeOptions.config?.public) return;
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) fail(401, 'Falta la sesión');
    const s = await one(
      `UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1 AND expires_at > now()
       RETURNING user_id`,
      [sha256(token)],
    );
    if (!s) fail(401, 'Sesión inválida o vencida');
    req.user = await one('SELECT * FROM users WHERE id = $1', [s.user_id]);
    req.tokenHash = sha256(token);
  });

  async function membership(req, wsId) {
    if (!/^[0-9a-f-]{36}$/.test(wsId)) fail(404, 'Espacio no encontrado');
    const m = await one('SELECT role FROM memberships WHERE workspace_id = $1 AND user_id = $2', [wsId, req.user.id]);
    if (!m) fail(404, 'Espacio no encontrado');
    return m.role;
  }
  async function requireOwner(req, wsId) {
    const role = await membership(req, wsId);
    if (role !== 'owner') fail(403, 'Solo el dueño puede hacer esto');
    if (requireOwner2fa && !req.user.totp_enabled) {
      fail(403, 'Activa la verificación en dos pasos para gestionar el equipo', { code: 'OWNER_NEEDS_2FA' });
    }
    return role;
  }

  /** Perfil visible para el usuario: dueños ven todos; miembros, los de sus carpetas. */
  async function visibleProfile(req, wsId, profileId, { includeDeleted = false } = {}) {
    const role = await membership(req, wsId);
    const p = await one('SELECT * FROM profiles WHERE id = $1 AND workspace_id = $2', [profileId, wsId]);
    if (!p || (!includeDeleted && p.deleted_at)) fail(404, 'Perfil no encontrado');
    if (role !== 'owner') {
      const ok = p.folder_id && (await one('SELECT 1 FROM folder_access WHERE folder_id = $1 AND user_id = $2', [p.folder_id, req.user.id]));
      if (!ok) fail(404, 'Perfil no encontrado');
    }
    return { p, role };
  }

  const sealed = (v, name) => {
    if (!v || typeof v !== 'object' || typeof v.ct !== 'string' || typeof v.iv !== 'string') fail(400, `${name} debe venir cifrado`);
    return JSON.stringify(v);
  };

  // Devuelve una sal falsa pero estable para correos que no existen (no revela si la cuenta existe).
  app.post('/v1/auth/prelogin', { config: { public: true } }, async (req) => {
    const email = normEmail(req.body?.email);
    const u = await one('SELECT kdf_salt, kdf_params FROM users WHERE email = $1', [email]);
    if (u) return { kdfSalt: u.kdf_salt, kdfParams: u.kdf_params };
    const fake = crypto.createHmac('sha256', serverSecret).update(email).digest().subarray(0, 16).toString('base64');
    return { kdfSalt: fake, kdfParams: DEFAULT_KDF };
  });

  app.post('/v1/auth/register', { config: { public: true } }, async (req) => {
    const b = req.body || {};
    // Máximo de cuentas nuevas por IP en cada ventana (evita crear cuentas en masa).
    if (tooMany(`reg|${req.ip}`, 30)) fail(429, 'Demasiados registros desde esta dirección. Espera 15 minutos.');
    noteAttempt(`reg|${req.ip}`);
    const email = normEmail(b.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Correo inválido');
    if (typeof b.authHash !== 'string' || b.authHash.length < 32) fail(400, 'authHash inválido');
    if (typeof b.publicKey !== 'string' || typeof b.kdfSalt !== 'string') fail(400, 'Faltan claves');
    const encPriv = sealed(b.encryptedPrivateKey, 'La clave privada');
    if (await one('SELECT 1 FROM users WHERE email = $1', [email])) fail(409, 'Ya existe una cuenta con ese correo');
    const id = uuid();
    await db.query(
      `INSERT INTO users (id, email, auth_hash, kdf_salt, kdf_params, public_key, encrypted_private_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, email, await hashAuth(b.authHash), b.kdfSalt, JSON.stringify(b.kdfParams || DEFAULT_KDF), b.publicKey, encPriv],
    );
    const token = await newSession(id, b.deviceName);
    return { token, user: publicUser(await one('SELECT * FROM users WHERE id = $1', [id])) };
  });

  app.post('/v1/auth/login', { config: { public: true } }, async (req) => {
    const email = normEmail(req.body?.email);
    const key = `${email}|${req.ip}`;
    const ipKey = `ip|${req.ip}`; // además del par correo+IP: una IP que prueba muchos correos
    if (tooMany(key) || tooMany(ipKey, 60)) fail(429, 'Demasiados intentos. Espera 15 minutos.');
    const u = await one('SELECT * FROM users WHERE email = $1', [email]);
    // Si el correo no existe se hace el mismo cálculo que si existiera, para que el tiempo no lo delate.
    if (!u) await hashAuth(String(req.body?.authHash ?? ''), 'AAAAAAAAAAAAAAAAAAAAAA==');
    if (!u || !(await verifyAuth(req.body?.authHash, u.auth_hash))) {
      noteAttempt(key);
      noteAttempt(ipKey);
      fail(401, 'Correo o contraseña incorrectos');
    }
    if (u.totp_enabled) {
      if (!req.body?.totp) fail(401, 'Escribe el código de tu app de autenticación', { code: 'TWO_FACTOR_REQUIRED' });
      if (!(await checkSecondFactor(u, req.body.totp))) {
        noteAttempt(key);
        noteAttempt(ipKey);
        fail(401, 'Código de verificación incorrecto', { code: 'TWO_FACTOR_INVALID' });
      }
    }
    attempts.delete(key);
    return { token: await newSession(u.id, req.body?.deviceName), user: publicUser(await one('SELECT * FROM users WHERE id = $1', [u.id])) };
  });

  app.post('/v1/auth/logout', async (req) => {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [req.tokenHash]);
    return { ok: true };
  });

  app.get('/v1/me', async (req) => publicUser(req.user));

  // ---------- verificación en dos pasos ----------

  app.post('/v1/auth/2fa/setup', async (req) => {
    if (req.user.totp_enabled) fail(409, 'La verificación en dos pasos ya está activa');
    const secret = newTotpSecret();
    await db.query('UPDATE users SET totp_pending = $2 WHERE id = $1', [req.user.id, sealTotp(secret)]);
    return { secret, uri: otpauthUri(secret, req.user.email) };
  });

  app.post('/v1/auth/2fa/enable', async (req) => {
    const u = req.user;
    if (u.totp_enabled) fail(409, 'La verificación en dos pasos ya está activa');
    if (!u.totp_pending) fail(400, 'Primero genera el código QR');
    const secret = openTotp(u.totp_pending);
    const counter = verifyTotp(secret, req.body?.code);
    if (counter === null) fail(400, 'Código incorrecto. Revisa que la hora del equipo y del teléfono estén bien.');
    const codes = newRecoveryCodes();
    await db.query(
      `UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_enabled = true, totp_last_counter = $2,
       recovery_codes = $3 WHERE id = $1`,
      [u.id, counter, JSON.stringify(codes.map(sha256))],
    );
    return { enabled: true, recoveryCodes: codes };
  });

  app.post('/v1/auth/2fa/disable', async (req) => {
    const u = req.user;
    if (!u.totp_enabled) fail(409, 'La verificación en dos pasos no está activa');
    if (!(await checkSecondFactor(u, req.body?.code))) fail(400, 'Código incorrecto');
    await db.query(
      "UPDATE users SET totp_secret = NULL, totp_enabled = false, totp_last_counter = -1, recovery_codes = '[]' WHERE id = $1",
      [u.id],
    );
    return { enabled: false };
  });

  // Clave pública de otra cuenta, para envolverle la clave del espacio al agregarla.
  app.get('/v1/users/lookup', async (req) => {
    const u = await one('SELECT id, email, public_key FROM users WHERE email = $1', [normEmail(req.query.email)]);
    if (!u) fail(404, 'No hay ninguna cuenta con ese correo. Pídele que se registre primero.');
    return { id: u.id, email: u.email, publicKey: u.public_key };
  });

  // ---------- espacios de trabajo ----------

  app.get('/v1/workspaces', async (req) => {
    const rows = await q(
      `SELECT w.id, w.name, w.key_version, m.role FROM workspaces w
       JOIN memberships m ON m.workspace_id = w.id AND m.user_id = $1 ORDER BY w.created_at`,
      [req.user.id],
    );
    const keys = await q('SELECT workspace_id, version, wrapped FROM workspace_keys WHERE user_id = $1', [req.user.id]);
    return rows.map((w) => ({
      id: w.id,
      name: w.name,
      role: w.role,
      keyVersion: w.key_version,
      keys: keys.filter((k) => k.workspace_id === w.id).map((k) => ({ version: k.version, wrapped: k.wrapped })),
    }));
  });

  app.post('/v1/workspaces', async (req) => {
    const name = String(req.body?.name || '').trim();
    if (!name) fail(400, 'El nombre es obligatorio');
    const wrapped = sealed(req.body?.wrappedKey, 'La clave del espacio');
    const id = uuid();
    await db.tx(async (t) => {
      await t.query('INSERT INTO workspaces (id, name, created_by) VALUES ($1,$2,$3)', [id, name, req.user.id]);
      await t.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1,$2,'owner')", [id, req.user.id]);
      await t.query('INSERT INTO workspace_keys (workspace_id, version, user_id, wrapped) VALUES ($1,1,$2,$3)', [id, req.user.id, wrapped]);
    });
    await log(id, req.user.id, 'workspace.create', { ip: req.ip });
    return { id, name, role: 'owner', keyVersion: 1 };
  });

  app.get('/v1/workspaces/:ws/members', async (req) => {
    await membership(req, req.params.ws);
    const rows = await q(
      `SELECT u.id, u.email, u.public_key, m.role, m.created_at FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 ORDER BY m.created_at`,
      [req.params.ws],
    );
    return rows.map((r) => ({ id: r.id, email: r.email, publicKey: r.public_key, role: r.role, since: r.created_at }));
  });

  /**
   * Agrega un miembro. La app del dueño envía la clave del espacio (todas las versiones vigentes)
   * envuelta con la clave pública del nuevo miembro.
   */
  app.post('/v1/workspaces/:ws/members', async (req) => {
    const ws = req.params.ws;
    await requireOwner(req, ws);
    const { userId, role = 'member', wrappedKeys } = req.body || {};
    if (!['owner', 'member'].includes(role)) fail(400, 'Rol inválido');
    if (!(await one('SELECT 1 FROM users WHERE id = $1', [userId]))) fail(404, 'Usuario no encontrado');
    if (await one('SELECT 1 FROM memberships WHERE workspace_id = $1 AND user_id = $2', [ws, userId])) fail(409, 'Ya es miembro');
    const versions = (await q('SELECT DISTINCT version FROM workspace_keys WHERE workspace_id = $1', [ws])).map((r) => r.version);
    const given = new Map((wrappedKeys || []).map((k) => [k.version, k.wrapped]));
    for (const v of versions) if (!given.has(v)) fail(400, `Falta la clave envuelta de la versión ${v}`);
    await db.tx(async (t) => {
      await t.query('INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1,$2,$3)', [ws, userId, role]);
      for (const v of versions) {
        await t.query('INSERT INTO workspace_keys (workspace_id, version, user_id, wrapped) VALUES ($1,$2,$3,$4)', [
          ws,
          v,
          userId,
          sealed(given.get(v), 'La clave del espacio'),
        ]);
      }
    });
    await log(ws, req.user.id, 'member.add', { ip: req.ip, details: { userId, role } });
    return { ok: true };
  });

  app.patch('/v1/workspaces/:ws/members/:userId', async (req) => {
    const ws = req.params.ws;
    await requireOwner(req, ws);
    const role = req.body?.role;
    if (!['owner', 'member'].includes(role)) fail(400, 'Rol inválido');
    if (role === 'member') await ensureAnotherOwner(ws, req.params.userId);
    const r = await one('UPDATE memberships SET role = $3 WHERE workspace_id = $1 AND user_id = $2 RETURNING role', [ws, req.params.userId, role]);
    if (!r) fail(404, 'No es miembro');
    await log(ws, req.user.id, 'member.role', { ip: req.ip, details: { userId: req.params.userId, role } });
    return { ok: true };
  });

  /**
   * Quita un miembro. Después la app del dueño debe rotar la clave (POST /keys) para que los
   * datos que se suban de ahí en adelante no se puedan leer con la clave que ese miembro conocía.
   */
  app.delete('/v1/workspaces/:ws/members/:userId', async (req) => {
    const ws = req.params.ws;
    await requireOwner(req, ws);
    await ensureAnotherOwner(ws, req.params.userId);
    await db.tx(async (t) => {
      const r = await t.query('DELETE FROM memberships WHERE workspace_id = $1 AND user_id = $2', [ws, req.params.userId]);
      if (!r.affectedRows && !r.rowCount) fail(404, 'No es miembro');
      await t.query('DELETE FROM workspace_keys WHERE workspace_id = $1 AND user_id = $2', [ws, req.params.userId]);
      await t.query('DELETE FROM folder_access WHERE user_id = $2 AND folder_id IN (SELECT id FROM folders WHERE workspace_id = $1)', [
        ws,
        req.params.userId,
      ]);
      await t.query('DELETE FROM profile_locks WHERE user_id = $2 AND profile_id IN (SELECT id FROM profiles WHERE workspace_id = $1)', [
        ws,
        req.params.userId,
      ]);
    });
    await log(ws, req.user.id, 'member.remove', { ip: req.ip, details: { userId: req.params.userId } });
    return { ok: true, rotateKey: true };
  });

  async function ensureAnotherOwner(ws, userId) {
    const owners = await q("SELECT user_id FROM memberships WHERE workspace_id = $1 AND role = 'owner'", [ws]);
    if (owners.length === 1 && owners[0].user_id === userId) fail(409, 'El espacio necesita al menos un dueño');
  }

  /** Nueva versión de la clave del espacio, envuelta para cada miembro actual. */
  app.post('/v1/workspaces/:ws/keys', async (req) => {
    const ws = req.params.ws;
    await requireOwner(req, ws);
    const { version, wrapped } = req.body || {};
    const w = await one('SELECT key_version FROM workspaces WHERE id = $1', [ws]);
    if (version !== w.key_version + 1) fail(409, `La versión nueva debe ser ${w.key_version + 1}`);
    const members = (await q('SELECT user_id FROM memberships WHERE workspace_id = $1', [ws])).map((r) => r.user_id);
    const given = new Map((wrapped || []).map((k) => [k.userId, k.wrapped]));
    for (const m of members) if (!given.has(m)) fail(400, 'Falta la clave envuelta de algún miembro');
    await db.tx(async (t) => {
      for (const m of members) {
        await t.query('INSERT INTO workspace_keys (workspace_id, version, user_id, wrapped) VALUES ($1,$2,$3,$4)', [
          ws,
          version,
          m,
          sealed(given.get(m), 'La clave del espacio'),
        ]);
      }
      await t.query('UPDATE workspaces SET key_version = $2 WHERE id = $1', [ws, version]);
    });
    await log(ws, req.user.id, 'workspace.rotateKey', { ip: req.ip, details: { version } });
    return { keyVersion: version };
  });

  // ---------- carpetas ----------

  app.get('/v1/workspaces/:ws/folders', async (req) => {
    const role = await membership(req, req.params.ws);
    const rows =
      role === 'owner'
        ? await q('SELECT id, name FROM folders WHERE workspace_id = $1 ORDER BY name', [req.params.ws])
        : await q(
            `SELECT f.id, f.name FROM folders f JOIN folder_access a ON a.folder_id = f.id AND a.user_id = $2
             WHERE f.workspace_id = $1 ORDER BY f.name`,
            [req.params.ws, req.user.id],
          );
    if (role === 'owner') {
      const access = await q(
        'SELECT a.folder_id, a.user_id FROM folder_access a JOIN folders f ON f.id = a.folder_id WHERE f.workspace_id = $1',
        [req.params.ws],
      );
      for (const f of rows) f.memberIds = access.filter((a) => a.folder_id === f.id).map((a) => a.user_id);
    }
    return rows;
  });

  app.post('/v1/workspaces/:ws/folders', async (req) => {
    await requireOwner(req, req.params.ws);
    const name = String(req.body?.name || '').trim();
    if (!name) fail(400, 'El nombre es obligatorio');
    const id = uuid();
    await db.query('INSERT INTO folders (id, workspace_id, name) VALUES ($1,$2,$3)', [id, req.params.ws, name]);
    return { id, name, memberIds: [] };
  });

  app.patch('/v1/workspaces/:ws/folders/:id', async (req) => {
    await requireOwner(req, req.params.ws);
    const name = String(req.body?.name || '').trim();
    if (!name) fail(400, 'El nombre es obligatorio');
    const r = await one('UPDATE folders SET name = $3 WHERE id = $1 AND workspace_id = $2 RETURNING id, name', [req.params.id, req.params.ws, name]);
    if (!r) fail(404, 'Carpeta no encontrada');
    return r;
  });

  app.delete('/v1/workspaces/:ws/folders/:id', async (req) => {
    await requireOwner(req, req.params.ws);
    await db.query('DELETE FROM folders WHERE id = $1 AND workspace_id = $2', [req.params.id, req.params.ws]);
    return { ok: true };
  });

  /** Reemplaza la lista de miembros que ven una carpeta. */
  app.put('/v1/workspaces/:ws/folders/:id/access', async (req) => {
    const ws = req.params.ws;
    await requireOwner(req, ws);
    if (!(await one('SELECT 1 FROM folders WHERE id = $1 AND workspace_id = $2', [req.params.id, ws]))) fail(404, 'Carpeta no encontrada');
    const ids = [...new Set(req.body?.userIds || [])];
    const members = new Set((await q('SELECT user_id FROM memberships WHERE workspace_id = $1', [ws])).map((r) => r.user_id));
    for (const id of ids) if (!members.has(id)) fail(400, 'Solo se pueden asignar miembros del espacio');
    await db.tx(async (t) => {
      await t.query('DELETE FROM folder_access WHERE folder_id = $1', [req.params.id]);
      for (const id of ids) await t.query('INSERT INTO folder_access (folder_id, user_id) VALUES ($1,$2)', [req.params.id, id]);
    });
    await log(ws, req.user.id, 'folder.access', { ip: req.ip, details: { folderId: req.params.id, userIds: ids } });
    return { memberIds: ids };
  });

  // ---------- perfiles ----------

  const profileView = (p, lock) => ({
    id: p.id,
    folderId: p.folder_id,
    name: p.name,
    tags: p.tags,
    color: p.color,
    secret: p.secret,
    headVersion: p.head_version,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    deletedAt: p.deleted_at,
    lock: lock && new Date(lock.expires_at) > new Date() ? { userId: lock.user_id, email: lock.email, deviceName: lock.device_name, since: lock.acquired_at } : null,
  });

  app.get('/v1/workspaces/:ws/profiles', async (req) => {
    const ws = req.params.ws;
    const role = await membership(req, ws);
    const trash = req.query.trash === '1';
    const params = [ws, req.user.id];
    const rows = await q(
      `SELECT p.*, l.user_id AS l_user, l.device_name AS l_device, l.acquired_at AS l_at, l.expires_at AS l_exp, u.email AS l_email
       FROM profiles p
       LEFT JOIN profile_locks l ON l.profile_id = p.id
       LEFT JOIN users u ON u.id = l.user_id
       WHERE p.workspace_id = $1 AND p.deleted_at IS ${trash ? 'NOT ' : ''}NULL
       ${role === 'owner' ? '' : 'AND p.folder_id IN (SELECT folder_id FROM folder_access WHERE user_id = $2)'}
       ORDER BY p.created_at`,
      role === 'owner' ? [ws] : params,
    );
    return rows.map((r) =>
      profileView(r, r.l_user && { user_id: r.l_user, email: r.l_email, device_name: r.l_device, acquired_at: r.l_at, expires_at: r.l_exp }),
    );
  });

  async function checkFolder(req, ws, role, folderId) {
    if (!folderId) {
      if (role !== 'owner') fail(403, 'Los miembros solo pueden guardar perfiles en sus carpetas');
      return null;
    }
    if (!(await one('SELECT 1 FROM folders WHERE id = $1 AND workspace_id = $2', [folderId, ws]))) fail(400, 'La carpeta no existe');
    if (role !== 'owner' && !(await one('SELECT 1 FROM folder_access WHERE folder_id = $1 AND user_id = $2', [folderId, req.user.id]))) {
      fail(403, 'No tienes acceso a esa carpeta');
    }
    return folderId;
  }

  app.post('/v1/workspaces/:ws/profiles', async (req) => {
    const ws = req.params.ws;
    const role = await membership(req, ws);
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) fail(400, 'El nombre es obligatorio');
    const id = b.id && /^[0-9a-f-]{36}$/.test(b.id) ? b.id : uuid();
    if (await one('SELECT 1 FROM profiles WHERE id = $1', [id])) fail(409, 'El perfil ya existe en la nube');
    const folderId = await checkFolder(req, ws, role, b.folderId);
    await db.query(
      `INSERT INTO profiles (id, workspace_id, folder_id, name, tags, color, secret, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, ws, folderId, name, JSON.stringify(cleanTags(b.tags)), String(b.color || ''), sealed(b.secret, 'Los datos del perfil'), req.user.id],
    );
    await log(ws, req.user.id, 'profile.create', { profileId: id, ip: req.ip });
    return profileView(await one('SELECT * FROM profiles WHERE id = $1', [id]));
  });

  app.patch('/v1/workspaces/:ws/profiles/:id', async (req) => {
    const ws = req.params.ws;
    const { role } = await visibleProfile(req, ws, req.params.id);
    const b = req.body || {};
    const sets = [];
    const params = [req.params.id];
    const add = (col, val) => {
      params.push(val);
      sets.push(`${col} = $${params.length}`);
    };
    if (b.name !== undefined) {
      if (!String(b.name).trim()) fail(400, 'El nombre es obligatorio');
      add('name', String(b.name).trim());
    }
    if (b.folderId !== undefined) add('folder_id', await checkFolder(req, ws, role, b.folderId));
    if (b.tags !== undefined) add('tags', JSON.stringify(cleanTags(b.tags)));
    if (b.color !== undefined) add('color', String(b.color));
    if (b.secret !== undefined) add('secret', sealed(b.secret, 'Los datos del perfil'));
    if (!sets.length) fail(400, 'Nada que cambiar');
    const p = await one(`UPDATE profiles SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, params);
    await log(ws, req.user.id, 'profile.update', { profileId: p.id, ip: req.ip, details: { fields: Object.keys(b) } });
    return profileView(p);
  });

  app.delete('/v1/workspaces/:ws/profiles/:id', async (req) => {
    const ws = req.params.ws;
    await visibleProfile(req, ws, req.params.id, { includeDeleted: true });
    if (req.query.permanent === '1') {
      await requireOwner(req, ws);
      await db.query('DELETE FROM profiles WHERE id = $1 AND deleted_at IS NOT NULL', [req.params.id]);
      await log(ws, req.user.id, 'profile.purge', { profileId: req.params.id, ip: req.ip });
      return { ok: true };
    }
    await assertNotLockedByOther(req, req.params.id);
    await db.query('UPDATE profiles SET deleted_at = now() WHERE id = $1', [req.params.id]);
    await log(ws, req.user.id, 'profile.trash', { profileId: req.params.id, ip: req.ip });
    return { ok: true };
  });

  app.post('/v1/workspaces/:ws/profiles/:id/restore', async (req) => {
    await visibleProfile(req, req.params.ws, req.params.id, { includeDeleted: true });
    await db.query('UPDATE profiles SET deleted_at = NULL WHERE id = $1', [req.params.id]);
    await log(req.params.ws, req.user.id, 'profile.restore', { profileId: req.params.id, ip: req.ip });
    return { ok: true };
  });

  // ---------- bloqueo de sesión ----------

  async function assertNotLockedByOther(req, profileId, deviceId) {
    const l = await one(
      `SELECT l.*, u.email FROM profile_locks l JOIN users u ON u.id = l.user_id WHERE profile_id = $1 AND expires_at > now()`,
      [profileId],
    );
    if (l && !(l.user_id === req.user.id && (!deviceId || l.device_id === deviceId))) {
      fail(409, `Perfil abierto por ${l.email}${l.device_name ? ` en ${l.device_name}` : ''}`, {
        lock: { email: l.email, deviceName: l.device_name, since: l.acquired_at },
      });
    }
  }

  /**
   * Toma el bloqueo del perfil. Solo lo consigue si está libre, vencido o ya es de este mismo
   * equipo. El cliente lo renueva cada ~20 s; si deja de hacerlo, vence solo en 60 s.
   */
  app.post('/v1/workspaces/:ws/profiles/:id/lock', async (req) => {
    const { p } = await visibleProfile(req, req.params.ws, req.params.id);
    const deviceId = String(req.body?.deviceId || '');
    if (!/^[0-9a-zA-Z-]{8,64}$/.test(deviceId)) fail(400, 'deviceId inválido');
    const row = await one(
      `INSERT INTO profile_locks (profile_id, user_id, device_id, device_name, expires_at)
       VALUES ($1,$2,$3,$4, now() + make_interval(secs => $5))
       ON CONFLICT (profile_id) DO UPDATE SET user_id = EXCLUDED.user_id, device_id = EXCLUDED.device_id,
         device_name = EXCLUDED.device_name, acquired_at = now(), expires_at = EXCLUDED.expires_at
       WHERE profile_locks.expires_at <= now() OR (profile_locks.user_id = $2 AND profile_locks.device_id = $3)
       RETURNING expires_at`,
      [p.id, req.user.id, deviceId, String(req.body?.deviceName || '').slice(0, 100), lockTtlSeconds],
    );
    if (!row) {
      await assertNotLockedByOther(req, p.id, deviceId);
      fail(409, 'No se pudo tomar el bloqueo; inténtalo de nuevo');
    }
    await log(req.params.ws, req.user.id, 'profile.open', { profileId: p.id, ip: req.ip, details: { deviceName: req.body?.deviceName } });
    return { expiresAt: row.expires_at, ttlSeconds: lockTtlSeconds, headVersion: p.head_version };
  });

  app.post('/v1/workspaces/:ws/profiles/:id/lock/renew', async (req) => {
    await visibleProfile(req, req.params.ws, req.params.id);
    const row = await one(
      `UPDATE profile_locks SET expires_at = now() + make_interval(secs => $4)
       WHERE profile_id = $1 AND user_id = $2 AND device_id = $3 RETURNING expires_at`,
      [req.params.id, req.user.id, String(req.body?.deviceId || ''), lockTtlSeconds],
    );
    if (!row) fail(409, 'El bloqueo ya no es tuyo');
    return { expiresAt: row.expires_at };
  });

  app.delete('/v1/workspaces/:ws/profiles/:id/lock', async (req) => {
    await visibleProfile(req, req.params.ws, req.params.id, { includeDeleted: true });
    const deviceId = String(req.query.deviceId || '');
    const force = req.query.force === '1';
    if (force) await requireOwner(req, req.params.ws);
    await db.query(
      force
        ? 'DELETE FROM profile_locks WHERE profile_id = $1'
        : 'DELETE FROM profile_locks WHERE profile_id = $1 AND user_id = $2 AND device_id = $3',
      force ? [req.params.id] : [req.params.id, req.user.id, deviceId],
    );
    if (force) await log(req.params.ws, req.user.id, 'profile.forceUnlock', { profileId: req.params.id, ip: req.ip });
    return { ok: true };
  });

  // ---------- bloques cifrados ----------

  app.post('/v1/workspaces/:ws/chunks/missing', async (req) => {
    await membership(req, req.params.ws);
    const ids = [...new Set(req.body?.ids || [])];
    if (ids.length > 20000) fail(400, 'Demasiados bloques en una consulta');
    for (const id of ids) if (!CHUNK_ID.test(id)) fail(400, 'Id de bloque inválido');
    const have = new Set((await q('SELECT id FROM chunks WHERE workspace_id = $1 AND id = ANY($2)', [req.params.ws, ids])).map((r) => r.id));
    return { missing: ids.filter((id) => !have.has(id)) };
  });

  app.put('/v1/workspaces/:ws/chunks/:id', async (req) => {
    await membership(req, req.params.ws);
    if (!CHUNK_ID.test(req.params.id)) fail(400, 'Id de bloque inválido');
    const body = req.body;
    if (!Buffer.isBuffer(body) || !body.length) fail(400, 'Envía el bloque como application/octet-stream');
    if (body.length > MAX_CHUNK) fail(413, 'Bloque demasiado grande');
    await storage.put(`${req.params.ws}/${req.params.id}`, body);
    await db.query('INSERT INTO chunks (workspace_id, id, size) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [
      req.params.ws,
      req.params.id,
      body.length,
    ]);
    return { ok: true };
  });

  app.get('/v1/workspaces/:ws/chunks/:id', async (req, reply) => {
    await membership(req, req.params.ws);
    if (!CHUNK_ID.test(req.params.id)) fail(400, 'Id de bloque inválido');
    const data = await storage.get(`${req.params.ws}/${req.params.id}`);
    if (!data) fail(404, 'Bloque no encontrado');
    reply.type('application/octet-stream');
    return data;
  });

  // ---------- versiones de la carpeta de datos ----------

  app.get('/v1/workspaces/:ws/profiles/:id/head', async (req) => {
    const { p } = await visibleProfile(req, req.params.ws, req.params.id);
    if (!p.head_version) return { version: 0 };
    const v = await one('SELECT * FROM profile_versions WHERE profile_id = $1 AND version = $2', [p.id, p.head_version]);
    return { version: v.version, manifest: v.manifest, keyVersion: v.key_version, size: Number(v.size), createdAt: v.created_at };
  });

  /**
   * Sube una versión nueva. Exige tener el bloqueo y partir de la versión actual (`baseVersion`),
   * para que nunca se pisen los datos de otro equipo. Todos los bloques deben existir ya.
   */
  app.post('/v1/workspaces/:ws/profiles/:id/versions', async (req) => {
    const ws = req.params.ws;
    const { p } = await visibleProfile(req, ws, req.params.id);
    const b = req.body || {};
    const lock = await one('SELECT 1 FROM profile_locks WHERE profile_id = $1 AND user_id = $2 AND device_id = $3', [
      p.id,
      req.user.id,
      String(b.deviceId || ''),
    ]);
    if (!lock) fail(409, 'Necesitas el bloqueo del perfil para subir sus datos');
    const chunkIds = [...new Set(b.chunkIds || [])];
    for (const id of chunkIds) if (!CHUNK_ID.test(id)) fail(400, 'Id de bloque inválido');
    const have = await q('SELECT id FROM chunks WHERE workspace_id = $1 AND id = ANY($2)', [ws, chunkIds]);
    if (have.length !== chunkIds.length) fail(400, 'Faltan bloques por subir');
    const manifest = sealed(b.manifest, 'El manifiesto');
    const w = await one('SELECT key_version FROM workspaces WHERE id = $1', [ws]);
    if (b.keyVersion !== w.key_version) fail(409, 'La clave del espacio cambió; vuelve a cargar las claves', { keyVersion: w.key_version });

    const version = await db.tx(async (t) => {
      const cur = (await t.query('SELECT head_version FROM profiles WHERE id = $1 FOR UPDATE', [p.id])).rows[0];
      if (cur.head_version !== b.baseVersion) {
        fail(409, 'Otro equipo subió una versión más nueva', { headVersion: cur.head_version });
      }
      const next = cur.head_version + 1;
      await t.query(
        'INSERT INTO profile_versions (profile_id, version, manifest, key_version, size, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
        [p.id, next, manifest, b.keyVersion, Number(b.size) || 0, req.user.id],
      );
      await t.query('UPDATE profiles SET head_version = $2, updated_at = now() WHERE id = $1', [p.id, next]);
      await t.query('DELETE FROM profile_versions WHERE profile_id = $1 AND version <= $2', [p.id, next - KEEP_VERSIONS]);
      return next;
    });
    await log(ws, req.user.id, 'profile.sync', { profileId: p.id, ip: req.ip, details: { version, size: Number(b.size) || 0 } });
    return { version };
  });

  // ---------- historial ----------

  app.get('/v1/workspaces/:ws/activity', async (req) => {
    const role = await membership(req, req.params.ws);
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const params = [req.params.ws, limit];
    let where = 'a.workspace_id = $1';
    if (req.query.profileId) {
      params.push(req.query.profileId);
      where += ` AND a.profile_id = $${params.length}`;
    }
    if (role !== 'owner') {
      params.push(req.user.id);
      where += ` AND a.user_id = $${params.length}`;
    }
    const rows = await q(
      `SELECT a.id, a.action, a.profile_id, a.ip, a.details, a.at, u.email FROM activity a LEFT JOIN users u ON u.id = a.user_id
       WHERE ${where} ORDER BY a.at DESC, a.id DESC LIMIT $2`,
      params,
    );
    return rows.map((r) => ({ id: Number(r.id), action: r.action, profileId: r.profile_id, ip: r.ip, details: r.details, at: r.at, email: r.email }));
  });

  app.get('/v1/health', { config: { public: true } }, async () => ({ ok: true }));

  return app;
}

export const DEFAULT_KDF = { alg: 'scrypt', N: 131072, r: 8, p: 1 };

function normEmail(e) {
  return String(e || '').trim().toLowerCase();
}

function cleanTags(tags) {
  const list = Array.isArray(tags) ? tags : [];
  return [...new Set(list.map((t) => String(t).trim()).filter(Boolean))].slice(0, 50);
}
