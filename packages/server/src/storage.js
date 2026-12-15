import fs from 'node:fs';
import path from 'node:path';

/**
 * Almacén de bloques cifrados en carpetas locales (desarrollo y servidores pequeños).
 * Misma interfaz que tendrá el controlador de S3 / R2 / B2: put, get, exists.
 */
export class FsStorage {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }

  #file(key) {
    if (!/^[0-9a-f-]+\/[0-9a-f]{64}$/.test(key)) throw new Error('Clave de bloque inválida');
    const [ws, id] = key.split('/');
    return path.join(this.dir, ws, id.slice(0, 2), id);
  }

  async put(key, buffer) {
    const file = this.#file(key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, file);
  }

  async get(key) {
    try {
      return fs.readFileSync(this.#file(key));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }

  async exists(key) {
    return fs.existsSync(this.#file(key));
  }
}
