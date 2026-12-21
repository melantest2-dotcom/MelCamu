import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { dataDir } from './paths.js';

const MAX_XPI = 50 * 1024 * 1024;

export function extensionsDir() {
  const dir = path.join(dataDir(), 'extensions');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function extensionDir(id) {
  if (!/^[a-z0-9-]+$/i.test(id)) throw new Error('Id de extensión inválido');
  return path.join(extensionsDir(), id);
}

/**
 * Descomprime un complemento de Firefox (.xpi, que es un zip) en la biblioteca local y lee su
 * manifiesto. Rechaza rutas que intenten salir de la carpeta destino.
 */
export function unpackXpi(buffer, id) {
  if (buffer.length > MAX_XPI) throw new Error('El archivo supera 50 MB');
  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new Error('El archivo no es un .xpi válido');
  }
  const entries = zip.getEntries();
  const manifestEntry = entries.find((e) => e.entryName === 'manifest.json');
  if (!manifestEntry) throw new Error('El .xpi no tiene manifest.json en la raíz');
  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.getData().toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('manifest.json inválido');
  }

  const dest = extensionDir(id);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const e of entries) {
    const target = path.resolve(dest, e.entryName);
    if (!target.startsWith(path.resolve(dest) + path.sep)) {
      fs.rmSync(dest, { recursive: true, force: true });
      throw new Error(`Ruta no permitida dentro del .xpi: ${e.entryName}`);
    }
    if (e.isDirectory) fs.mkdirSync(target, { recursive: true });
    else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, e.getData());
    }
  }

  const gecko = manifest.browser_specific_settings?.gecko || manifest.applications?.gecko || {};
  return {
    name: localized(manifest.name, dest, manifest.default_locale) || 'Extensión sin nombre',
    version: String(manifest.version || ''),
    geckoId: gecko.id || null,
    manifestVersion: manifest.manifest_version,
  };
}

/** Resuelve nombres «__MSG_x__» con el archivo de idioma por defecto de la extensión. */
function localized(value, dir, locale) {
  const m = typeof value === 'string' && value.match(/^__MSG_(.+)__$/);
  if (!m || !locale) return value;
  try {
    const msgs = JSON.parse(fs.readFileSync(path.join(dir, '_locales', locale, 'messages.json'), 'utf8'));
    const key = Object.keys(msgs).find((k) => k.toLowerCase() === m[1].toLowerCase());
    return key ? msgs[key].message : value;
  } catch {
    return value;
  }
}

export function removeExtensionFiles(id) {
  fs.rmSync(extensionDir(id), { recursive: true, force: true });
}
