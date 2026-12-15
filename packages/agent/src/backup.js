import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { once } from 'node:events';

/**
 * Copia de seguridad portátil: un solo archivo .melcamu con los perfiles tal cual (cookies, sesiones,
 * datos de los sitios, contraseñas guardadas), sus proxies, carpetas y extensiones.
 *
 * Formato:
 *   «MELCAMU7-BACKUP 1\n» + cabecera JSON + «\n» + datos + etiqueta GCM (16 bytes)
 *   datos = AES-256-GCM( gzip( registros ) ), clave = scrypt(contraseña, sal)
 *   registro = [u32 largo del nombre][nombre][u64 tamaño][contenido]
 * Se escribe y se lee por partes, así que no carga en memoria perfiles de cientos de MB.
 */

const MAGIC = 'MELCAMU7-BACKUP 1\n';
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 8;

/** Lo que Firefox vuelve a crear solo: no hace falta llevarlo (y pesa mucho). */
const SKIP = new Set(['cache2', 'startupCache', 'crashes', 'minidumps', 'datareporting', 'saved-telemetry-pings', 'safebrowsing', 'shader-cache', 'parent.lock', 'lock', '.parentlock']);

const deriveKey = (password, salt) => crypto.scryptSync(String(password).normalize('NFC'), salt, 32, SCRYPT);

function checkPassword(password) {
  if (String(password || '').length < MIN_PASSWORD) throw new Error(`La contraseña debe tener al menos ${MIN_PASSWORD} caracteres`);
}

/** Archivos de una carpeta, recursivo, sin lo que se puede rehacer. */
export function listFiles(root, rel = '') {
  const out = [];
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (SKIP.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(root, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

function recordHeader(name, size) {
  const n = Buffer.from(name, 'utf8');
  const h = Buffer.alloc(4 + n.length + 8);
  h.writeUInt32BE(n.length, 0);
  n.copy(h, 4);
  h.writeBigUInt64BE(BigInt(size), 4 + n.length);
  return h;
}

/**
 * Escribe la copia. `items` = [{ name, buffer }] (en memoria) o [{ name, file }] (se lee del disco).
 * Escribe primero en un temporal y lo renombra al terminar.
 */
export async function writeBackup(dest, password, items, meta = {}) {
  checkPassword(password);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt), iv);
  const head = { app: 'MelCamu7', format: 1, cipher: 'aes-256-gcm', kdf: 'scrypt', salt: salt.toString('base64'), iv: iv.toString('base64'), createdAt: new Date().toISOString(), ...meta };
  const tmp = `${dest}.part`;
  fs.writeFileSync(tmp, MAGIC + JSON.stringify(head) + '\n');

  async function* records() {
    for (const it of items) {
      if (it.buffer) {
        yield recordHeader(it.name, it.buffer.length);
        yield it.buffer;
        continue;
      }
      // Tamaño leído justo antes de copiarlo; si el archivo cambia mientras tanto, se ajusta.
      const size = fs.statSync(it.file).size;
      yield recordHeader(it.name, size);
      let sent = 0;
      const fd = fs.openSync(it.file, 'r');
      try {
        const chunk = Buffer.alloc(1 << 20);
        while (sent < size) {
          const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, size - sent), null);
          if (n <= 0) break;
          sent += n;
          yield Buffer.from(chunk.subarray(0, n));
        }
      } finally {
        fs.closeSync(fd);
      }
      if (sent < size) yield Buffer.alloc(size - sent); // se acortó al copiarlo: se rellena
    }
  }

  try {
    await pipeline(Readable.from(records()), zlib.createGzip({ level: 6 }), cipher, fs.createWriteStream(tmp, { flags: 'a' }));
    fs.appendFileSync(tmp, cipher.getAuthTag());
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return fs.statSync(dest).size;
}

/** Lee la cabecera (sin descifrar). */
export function readBackupHeader(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('utf8');
    if (!text.startsWith(MAGIC)) throw new Error('El archivo no es una copia de MelCamu7');
    const end = text.indexOf('\n', MAGIC.length);
    if (end < 0) throw new Error('La copia está dañada');
    const header = JSON.parse(text.slice(MAGIC.length, end));
    return { header, offset: Buffer.byteLength(text.slice(0, end + 1)) };
  } finally {
    fs.closeSync(fd);
  }
}

const SAFE_NAME = /^(manifest\.json|(profiles|extensions)\/[a-z0-9-]+\/[^\0]+)$/i;

/**
 * Descifra la copia en una carpeta de preparación. Solo si la contraseña es correcta y el archivo
 * está intacto (etiqueta GCM) la devuelve; si no, borra lo extraído y lanza un error.
 */
export async function extractBackup(file, password, stagingDir) {
  const { header, offset } = readBackupHeader(file);
  const size = fs.statSync(file).size;
  if (size < offset + 16) throw new Error('La copia está dañada');
  const tag = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  fs.readSync(fd, tag, 0, 16, size - 16);
  fs.closeSync(fd);
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, Buffer.from(header.salt, 'base64')), Buffer.from(header.iv, 'base64'));
  decipher.setAuthTag(tag);

  fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.mkdirSync(stagingDir, { recursive: true });
  const root = path.resolve(stagingDir);
  const gunzip = zlib.createGunzip();

  const parse = async () => {
    const it = gunzip[Symbol.asyncIterator]();
    let buf = Buffer.alloc(0);
    const fill = async (n) => {
      while (buf.length < n) {
        const { value, done } = await it.next();
        if (done) return false;
        buf = buf.length ? Buffer.concat([buf, value]) : value;
      }
      return true;
    };
    for (;;) {
      if (!(await fill(4))) {
        if (buf.length) throw new Error('La copia está dañada');
        return;
      }
      const nameLen = buf.readUInt32BE(0);
      if (nameLen > 4096) throw new Error('La copia está dañada');
      if (!(await fill(4 + nameLen + 8))) throw new Error('La copia está dañada');
      const name = buf.subarray(4, 4 + nameLen).toString('utf8');
      let remaining = Number(buf.readBigUInt64BE(4 + nameLen));
      buf = buf.subarray(4 + nameLen + 8);
      const target = path.resolve(root, name);
      if (!SAFE_NAME.test(name) || name.split('/').includes('..') || !target.startsWith(root + path.sep)) throw new Error(`Ruta no permitida en la copia: ${name}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const out = fs.createWriteStream(target);
      while (remaining > 0) {
        if (!buf.length && !(await fill(1))) throw new Error('La copia está dañada');
        const take = buf.subarray(0, Math.min(buf.length, remaining));
        buf = buf.subarray(take.length);
        remaining -= take.length;
        if (!out.write(take)) await once(out, 'drain');
      }
      out.end();
      await once(out, 'close');
    }
  };

  try {
    await Promise.all([pipeline(fs.createReadStream(file, { start: offset, end: size - 17 }), decipher, gunzip), parse()]);
  } catch (e) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    if (/unable to authenticate|auth/i.test(e.message)) throw new Error('Contraseña incorrecta o archivo dañado');
    if (/incorrect header check|unexpected end/i.test(e.message)) throw new Error('Contraseña incorrecta o archivo dañado');
    throw e;
  }
  const manifestFile = path.join(stagingDir, 'manifest.json');
  if (!fs.existsSync(manifestFile)) throw new Error('La copia no tiene la lista de perfiles');
  return { header, manifest: JSON.parse(fs.readFileSync(manifestFile, 'utf8')) };
}
