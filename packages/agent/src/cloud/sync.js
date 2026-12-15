import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { chunkId, encryptChunk, decryptChunk, sealJson, openJson } from './crypto.js';

export const CHUNK_SIZE = 1024 * 1024;
const STATE_FILE = '.melcamu-sync.json';
const PARALLEL = 4;

/**
 * Carpetas y archivos de Firefox que no se sincronizan: caché regenerable, informes de errores y
 * archivos de bloqueo del proceso. Las cookies, el almacenamiento y el historial sí viajan.
 */
const EXCLUDE = [
  /^cache2(\/|$)/,
  /^startupCache(\/|$)/,
  /^shader-cache(\/|$)/,
  /^crashes(\/|$)/,
  /^minidumps(\/|$)/,
  /^datareporting(\/|$)/,
  /^saved-telemetry-pings(\/|$)/,
  /^storage\/temporary(\/|$)/,
  /^(lock|\.parentlock|parent\.lock)$/,
  new RegExp(`^${STATE_FILE.replace('.', '\\.')}$`),
];

export const isExcluded = (rel) => EXCLUDE.some((re) => re.test(rel));

function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (isExcluded(rel)) continue;
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

function* pieces(buf) {
  for (let i = 0; i < buf.length; i += CHUNK_SIZE) yield buf.subarray(i, i + CHUNK_SIZE);
  if (buf.length === 0) return;
}

async function pool(items, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

export function readState(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, STATE_FILE), 'utf8'));
  } catch {
    return { version: 0 };
  }
}

function writeState(dir, state) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(state));
}

/**
 * Sube la carpeta de datos del perfil: la parte en bloques de 1 MB, sube solo los que el servidor no
 * tiene y registra una versión nueva con el manifiesto cifrado.
 * `client` es el cliente HTTP de la nube; `keyset` la versión vigente de la clave del espacio.
 */
export async function uploadProfile({ client, workspaceId, profileId, dir, keyset, baseVersion, deviceId, onProgress }) {
  const files = [];
  const blobs = new Map();
  let size = 0;
  for (const rel of walk(dir).sort()) {
    const full = path.join(dir, rel);
    const data = fs.readFileSync(full);
    const ids = [];
    for (const piece of pieces(data)) {
      const id = chunkId(keyset, piece);
      ids.push(id);
      if (!blobs.has(id)) blobs.set(id, piece);
    }
    files.push({ p: rel, size: data.length, mtime: fs.statSync(full).mtimeMs, chunks: ids });
    size += data.length;
  }
  const ids = [...blobs.keys()];
  // Sin cambios desde la última subida desde este equipo: no se crea otra versión.
  const digest = crypto.createHash('sha256').update(JSON.stringify(files.map((f) => [f.p, f.chunks]))).digest('hex');
  const state = readState(dir);
  if (state.version === baseVersion && state.digest === digest && state.keyVersion === keyset.version) {
    return { version: baseVersion, skipped: true, uploadedChunks: 0, totalChunks: ids.length, size };
  }
  const { missing } = ids.length ? await client.post(`/v1/workspaces/${workspaceId}/chunks/missing`, { ids }) : { missing: [] };
  let done = 0;
  await pool(missing, async (id) => {
    await client.putBinary(`/v1/workspaces/${workspaceId}/chunks/${id}`, await encryptChunk(keyset, id, blobs.get(id)));
    onProgress?.({ phase: 'upload', done: ++done, total: missing.length });
  });
  const manifest = sealJson(keyset.meta, { files, createdAt: new Date().toISOString() }, `manifest/${profileId}`);
  const { version } = await client.post(`/v1/workspaces/${workspaceId}/profiles/${profileId}/versions`, {
    baseVersion,
    deviceId,
    keyVersion: keyset.version,
    manifest,
    chunkIds: ids,
    size,
  });
  writeState(dir, { version, digest, keyVersion: keyset.version });
  return { version, uploadedChunks: missing.length, totalChunks: ids.length, size };
}

/**
 * Trae la versión más nueva de la nube a la carpeta local. Reutiliza los bloques que ya están en
 * disco (solo descarga lo que cambió) y borra los archivos que ya no existen en esa versión.
 * `keysets` es un mapa versión → subclaves, porque una versión vieja puede usar una clave anterior.
 */
export async function downloadProfile({ client, workspaceId, profileId, dir, keysets, onProgress }) {
  const head = await client.get(`/v1/workspaces/${workspaceId}/profiles/${profileId}/head`);
  const local = readState(dir);
  if (!head.version || head.version === local.version) return { version: local.version, changed: false };
  const keyset = keysets.get(head.keyVersion);
  if (!keyset) throw new Error(`Falta la clave del espacio versión ${head.keyVersion}`);
  const { files } = openJson(keyset.meta, head.manifest, `manifest/${profileId}`);

  // Bloques que ya tenemos en disco (con la misma clave): no hace falta bajarlos.
  const known = new Map();
  for (const rel of walk(dir)) {
    const data = fs.readFileSync(path.join(dir, rel));
    for (const piece of pieces(data)) known.set(chunkId(keyset, piece), piece);
  }
  const needed = [...new Set(files.flatMap((f) => f.chunks))].filter((id) => !known.has(id));
  let done = 0;
  await pool(needed, async (id) => {
    const blob = await client.getBinary(`/v1/workspaces/${workspaceId}/chunks/${id}`);
    known.set(id, await decryptChunk(keyset, id, blob));
    onProgress?.({ phase: 'download', done: ++done, total: needed.length });
  });

  const keep = new Set();
  for (const f of files) {
    const rel = path.normalize(f.p);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Ruta inválida en el manifiesto: ${f.p}`);
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const data = Buffer.concat(f.chunks.map((id) => known.get(id)));
    if (data.length !== f.size) throw new Error(`Tamaño inesperado en ${f.p}`);
    fs.writeFileSync(full, data);
    if (f.mtime) fs.utimesSync(full, new Date(), new Date(f.mtime));
    keep.add(f.p);
  }
  for (const rel of walk(dir)) if (!keep.has(rel)) fs.rmSync(path.join(dir, rel), { force: true });
  const digest = crypto.createHash('sha256').update(JSON.stringify(files.map((f) => [f.p, f.chunks]))).digest('hex');
  writeState(dir, { version: head.version, digest, keyVersion: head.keyVersion });
  return { version: head.version, changed: true, downloadedChunks: needed.length };
}
