import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

/**
 * Cifrado de extremo a extremo de MelCamu7. Todo ocurre en el equipo del usuario.
 *
 *  contraseña ──scrypt──► clave maestra ──HKDF──► authHash   (lo único que ve el servidor; lo vuelve a hashear)
 *                                        └─HKDF──► encKey     (cifra la clave privada X25519 del usuario)
 *
 *  clave del espacio (32 bytes al azar, con versiones)
 *    · se guarda envuelta para cada miembro: ECDH X25519 efímero + HKDF + AES-256-GCM
 *    · de ella salen subclaves: id de bloque (HMAC), cifrado de bloques y cifrado de metadatos
 */

const scrypt = promisify(crypto.scrypt);
const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

export const DEFAULT_KDF = { alg: 'scrypt', N: 131072, r: 8, p: 1 };

const hkdf = (key, info, len = 32) => Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), Buffer.from(info), len));

// ---------- cuenta ----------

export async function deriveAccountKeys(password, saltB64, params = DEFAULT_KDF) {
  if (params.alg !== 'scrypt') throw new Error('KDF no soportado');
  if (!password || password.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres');
  const master = await scrypt(String(password).normalize('NFKC'), Buffer.from(saltB64, 'base64'), 32, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 256 * 1024 * 1024,
  });
  return {
    authHash: hkdf(master, 'melcamu7/auth').toString('base64'),
    encKey: hkdf(master, 'melcamu7/enc'),
  };
}

export const newSalt = () => crypto.randomBytes(16).toString('base64');

// ---------- AES-256-GCM ----------

export function seal(key, plaintext, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plaintext), c.final(), c.getAuthTag()]);
  return { v: 1, iv: iv.toString('base64'), ct: ct.toString('base64') };
}

export function open(key, box, aad) {
  if (!box || box.v !== 1) throw new Error('Formato cifrado desconocido');
  const raw = Buffer.from(box.ct, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  if (aad) d.setAAD(Buffer.from(aad));
  d.setAuthTag(raw.subarray(raw.length - 16));
  try {
    return Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]);
  } catch {
    throw new Error('No se pudo descifrar: clave incorrecta o datos alterados');
  }
}

export const sealJson = (key, obj, aad) => seal(key, Buffer.from(JSON.stringify(obj)), aad);
export const openJson = (key, box, aad) => JSON.parse(open(key, box, aad).toString('utf8'));

// ---------- claves del usuario (X25519) ----------

export function generateUserKeys(encKey) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return {
    publicKey: publicKey.export({ format: 'jwk' }).x,
    encryptedPrivateKey: seal(encKey, privateKey.export({ format: 'der', type: 'pkcs8' }), 'melcamu7/private-key'),
  };
}

export function decryptPrivateKey(encKey, encryptedPrivateKey) {
  const der = open(encKey, encryptedPrivateKey, 'melcamu7/private-key');
  return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

export const privateKeyToDer = (k) => k.export({ format: 'der', type: 'pkcs8' });
export const privateKeyFromDer = (der) => crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });

const publicKeyFromB64 = (x) => crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' });

/** Huella corta de una clave pública, para comprobarla en persona o por otro canal. */
export function keyFingerprint(publicKeyB64) {
  const h = crypto.createHash('sha256').update(Buffer.from(publicKeyB64, 'base64url')).digest('hex').slice(0, 20);
  return h.match(/.{4}/g).join(' ');
}

// ---------- clave del espacio ----------

export const newWorkspaceKey = () => crypto.randomBytes(32);

/** Envuelve la clave del espacio para la clave pública de un miembro. */
export function wrapKey(recipientPublicKeyB64, workspaceKey) {
  const eph = crypto.generateKeyPairSync('x25519');
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: publicKeyFromB64(recipientPublicKeyB64) });
  const epk = eph.publicKey.export({ format: 'jwk' }).x;
  const kek = hkdf(shared, `melcamu7/wrap/${epk}/${recipientPublicKeyB64}`);
  return { ...seal(kek, workspaceKey, 'melcamu7/workspace-key'), epk };
}

export function unwrapKey(privateKey, myPublicKeyB64, wrapped) {
  const shared = crypto.diffieHellman({ privateKey, publicKey: publicKeyFromB64(wrapped.epk) });
  const kek = hkdf(shared, `melcamu7/wrap/${wrapped.epk}/${myPublicKeyB64}`);
  return open(kek, wrapped, 'melcamu7/workspace-key');
}

/** Subclaves de una versión de la clave del espacio. */
export function workspaceKeyset(workspaceKey, version) {
  return {
    version,
    raw: workspaceKey, // necesaria para envolverla a miembros nuevos; nunca sale del equipo sin cifrar
    chunkId: hkdf(workspaceKey, 'melcamu7/chunk-id'),
    chunkEnc: hkdf(workspaceKey, 'melcamu7/chunk-enc'),
    meta: hkdf(workspaceKey, 'melcamu7/meta'),
  };
}

// ---------- bloques ----------

/** Id de bloque: HMAC del contenido con una clave del espacio (el servidor no puede adivinarlo). */
export const chunkId = (keyset, data) => crypto.createHmac('sha256', keyset.chunkId).update(data).digest('hex');

/** Formato binario: [1 byte versión][12 bytes iv][datos comprimidos y cifrados][16 bytes tag]. */
export async function encryptChunk(keyset, id, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyset.chunkEnc, iv);
  c.setAAD(Buffer.from(id));
  const body = Buffer.concat([c.update(await gzip(data, { level: 6 })), c.final(), c.getAuthTag()]);
  return Buffer.concat([Buffer.from([1]), iv, body]);
}

export async function decryptChunk(keyset, id, blob) {
  if (blob[0] !== 1) throw new Error('Formato de bloque desconocido');
  const iv = blob.subarray(1, 13);
  const body = blob.subarray(13);
  const d = crypto.createDecipheriv('aes-256-gcm', keyset.chunkEnc, iv);
  d.setAAD(Buffer.from(id));
  d.setAuthTag(body.subarray(body.length - 16));
  let plain;
  try {
    plain = await gunzip(Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]));
  } catch {
    throw new Error(`Bloque ${id.slice(0, 8)} dañado o con clave incorrecta`);
  }
  if (chunkId(keyset, plain) !== id) throw new Error(`Bloque ${id.slice(0, 8)} no coincide con su id`);
  return plain;
}
