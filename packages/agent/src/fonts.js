import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

/**
 * Fuentes de la huella.
 *
 * Probado con Pixelscan: si el navegador oculta fuentes que el sistema sí tiene (la lista fija de
 * Camoufox muestra ~100 de las ~350 de un Windows típico), se detecta «Masking». En cambio, mostrar
 * las fuentes reales del equipo y ocultar solo unas pocas poco comunes pasa sin detección.
 *
 * Por eso, cuando el perfil usa el mismo sistema que el equipo, se muestran las fuentes instaladas
 * menos 8–24 fuentes «extra» (no estándar) elegidas a partir del id del perfil: cada perfil tiene un
 * conjunto distinto y siempre el mismo entre sesiones.
 */

export const HOST_OS = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';

/** Familias que trae el propio sistema (Windows 10/11, macOS, Linux comunes): nunca se ocultan. */
export const SYSTEM_FONT = new RegExp(
  '^(' +
    [
      'Segoe', 'Sitka', 'Cascadia', 'Bahnschrift', 'Ink Free', 'Gadugi', 'Ebrima', 'Nirmala', 'Javanese', 'Leelawadee',
      'Microsoft', 'MS ', 'Myanmar', 'Mongolian', 'Malgun', 'Yu ', 'SimSun', 'NSimSun', 'MingLiU', 'PMingLiU', 'Sylfaen',
      'Symbol', 'Webdings', 'Wingdings', 'Marlett', 'Gabriola', 'Candara', 'Consolas', 'Constantia', 'Corbel', 'Calibri',
      'Cambria', 'HoloLens', 'Lucida Console', 'Lucida Sans Unicode', 'Palatino Linotype', 'Franklin Gothic Medium',
      'Trebuchet', 'Georgia', 'Verdana', 'Tahoma', 'Times New Roman', 'Arial', 'Courier New', 'Comic Sans', 'Impact',
      'MV Boli', 'Mistral', 'Gill Sans', 'Lucida', 'Noto', 'DejaVu', 'Liberation', 'Ubuntu', 'Helvetica', 'SF ', 'Apple',
      'Twemoji',
    ]
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|') +
    ')',
  'i',
);

let cache;

/** Familias de fuentes instaladas en este equipo (null si no se pueden leer). */
export function installedFonts() {
  if (cache !== undefined) return cache;
  cache = null;
  try {
    let out;
    if (process.platform === 'win32') {
      out = execFileSync(
        'powershell',
        ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object Name'],
        { timeout: 20000, windowsHide: true, maxBuffer: 1e7 },
      ).toString();
    } else {
      out = execFileSync('fc-list', [':', 'family'], { timeout: 20000, maxBuffer: 1e7 }).toString().replace(/,/g, '\n');
    }
    const names = [...new Set(out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (names.length > 20) cache = names;
  } catch {
    /* sin lista: se usan las fuentes reales sin tocar */
  }
  return cache;
}

/** Generador pseudoaleatorio determinista a partir de un texto (el id del perfil). */
function seeded(text) {
  let h = crypto.createHash('sha256').update(String(text)).digest();
  let i = 0;
  return () => {
    if (i + 4 > h.length) {
      h = crypto.createHash('sha256').update(h).digest();
      i = 0;
    }
    const v = h.readUInt32LE(i);
    i += 4;
    return v / 0x100000000;
  };
}

/**
 * Lista de fuentes para un perfil cuyo sistema coincide con el del equipo.
 * `standard` = las fuentes estándar del sistema (la lista de Camoufox): nunca se ocultan.
 */
export function profileFonts(profileId, standard = [], installed = installedFonts()) {
  if (!installed) return null;
  const std = new Set(standard.map((f) => f.toLowerCase()));
  // Solo se ocultan fuentes que instalan otros programas (Office, AutoCAD…), nunca las del sistema:
  // Pixelscan detecta «Masking» si falta, por ejemplo, «Segoe UI Variable Small» en un Windows 11.
  const extra = installed.filter((f) => !std.has(f.toLowerCase()) && !SYSTEM_FONT.test(f));
  const rnd = seeded(`fonts/${profileId}`);
  const count = Math.min(extra.length, 8 + Math.floor(rnd() * 17)); // 8–24
  const pool = [...extra];
  const hidden = new Set();
  while (hidden.size < count && pool.length) hidden.add(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  return installed.filter((f) => !hidden.has(f));
}
