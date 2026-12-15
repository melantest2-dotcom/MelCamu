import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

/** Carpeta raíz de datos del agente. Se puede cambiar con MELCAMU_DATA_DIR. */
export function dataDir() {
  const base =
    process.env.MELCAMU_DATA_DIR ||
    (process.platform === 'win32'
      ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'MelCamu7')
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support', 'MelCamu7')
        : path.join(os.homedir(), '.config', 'melcamu7'));
  fs.mkdirSync(base, { recursive: true });
  return base;
}

export function profilesDir() {
  const dir = path.join(dataDir(), 'profiles');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Carpeta de datos del navegador de un perfil (cookies, almacenamiento, caché, historial). */
export function profileDataDir(profileId) {
  if (!/^[a-z0-9-]+$/i.test(profileId)) throw new Error('Id de perfil inválido');
  return path.join(profilesDir(), profileId);
}

export function dbFile() {
  return path.join(dataDir(), 'db.json');
}

/** Archivo donde el agente publica su puerto y su clave para la app de escritorio. */
export function agentInfoFile() {
  return path.join(dataDir(), 'agent.json');
}
