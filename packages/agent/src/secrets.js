import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataDir } from './paths.js';

/**
 * Cifrado en reposo de las credenciales que el agente guarda en db.json (contraseñas de proxy y
 * token de sesión de la nube). AES-256-GCM con la «clave del equipo»:
 *   · con la app de escritorio, vive en el almacén seguro del sistema (DPAPI / Llavero) y llega por stdin;
 *   · si el agente corre solo, cae a `cloud-device.key`, un archivo solo legible por el usuario.
 */

export const PREFIX = 'enc:v1:';
const AAD = Buffer.from('melcamu7/db-secret');

export const isSealed = (v) => typeof v === 'string' && v.startsWith(PREFIX);

export function sealString(key, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(AAD);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final(), c.getAuthTag()]);
  return PREFIX + Buffer.concat([iv, ct]).toString('base64');
}

/** Devuelve el texto o lanza si la clave no corresponde o el dato fue alterado. */
export function openString(key, sealed) {
  const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAAD(AAD);
  d.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8');
}

export const deviceKeyFile = () => path.join(dataDir(), 'cloud-device.key');

/** Clave del archivo local; se crea (modo 0600) si `create` y todavía no existe. */
export function fileKey({ create = false } = {}) {
  const file = deviceKeyFile();
  if (!fs.existsSync(file)) {
    if (!create) return null;
    fs.writeFileSync(file, crypto.randomBytes(32), { mode: 0o600 });
  }
  const key = fs.readFileSync(file);
  return key.length === 32 ? key : null;
}

/**
 * Claves para el almacén: la principal (sistema si hay, si no el archivo) y, mientras exista, la del
 * archivo como respaldo para migrar datos que se cifraron antes de contar con el almacén del sistema.
 */
export function storeKeys(providedKey) {
  const provided = providedKey && providedKey.length === 32 ? providedKey : null;
  if (provided) return { primary: provided, fallbacks: [fileKey()].filter(Boolean) };
  return { primary: fileKey({ create: true }), fallbacks: [] };
}
