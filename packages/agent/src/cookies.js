/**
 * Conversión de cookies entre el formato de Playwright, JSON (estilo extensiones tipo EditThisCookie)
 * y el formato Netscape (cookies.txt).
 */

const SAME_SITE = { strict: 'Strict', lax: 'Lax', none: 'None', no_restriction: 'None', unspecified: 'Lax' };

/** Acepta cookies en JSON: arreglo de objetos de Playwright o de extensiones de navegador. */
export function fromJson(text) {
  const raw = typeof text === 'string' ? JSON.parse(text) : text;
  const list = Array.isArray(raw) ? raw : raw?.cookies;
  if (!Array.isArray(list)) throw new Error('Se esperaba un arreglo de cookies');
  return list.map((c, i) => {
    if (!c.name || c.value === undefined || !(c.domain || c.url)) {
      throw new Error(`Cookie ${i + 1}: faltan name, value o domain`);
    }
    const expires = c.expires ?? c.expirationDate;
    const sameSite = SAME_SITE[String(c.sameSite ?? '').toLowerCase()];
    return {
      name: String(c.name),
      value: String(c.value),
      ...(c.domain ? { domain: c.domain, path: c.path || '/' } : { url: c.url }),
      expires: typeof expires === 'number' && expires > 0 ? Math.floor(expires) : -1,
      httpOnly: Boolean(c.httpOnly),
      secure: Boolean(c.secure),
      ...(sameSite ? { sameSite } : {}),
    };
  });
}

export function toJson(cookies) {
  return JSON.stringify(cookies, null, 2);
}

/** Lee un archivo cookies.txt (formato Netscape). */
export function fromNetscape(text) {
  const cookies = [];
  for (let line of text.split(/\r?\n/)) {
    let httpOnly = false;
    if (line.startsWith('#HttpOnly_')) {
      httpOnly = true;
      line = line.slice('#HttpOnly_'.length);
    }
    if (!line.trim() || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    const [domain, , path, secure, expires, name, ...value] = parts;
    const exp = Number(expires);
    cookies.push({
      name,
      value: value.join('\t'),
      domain,
      path: path || '/',
      expires: exp > 0 ? exp : -1,
      httpOnly,
      secure: secure.toUpperCase() === 'TRUE',
    });
  }
  return cookies;
}

export function toNetscape(cookies) {
  const lines = ['# Netscape HTTP Cookie File', '# Exportado por MelCamu7', ''];
  for (const c of cookies) {
    const domain = c.domain || '';
    lines.push(
      [
        (c.httpOnly ? '#HttpOnly_' : '') + domain,
        domain.startsWith('.') ? 'TRUE' : 'FALSE',
        c.path || '/',
        c.secure ? 'TRUE' : 'FALSE',
        c.expires > 0 ? Math.floor(c.expires) : 0,
        c.name,
        c.value,
      ].join('\t'),
    );
  }
  return lines.join('\n') + '\n';
}

export function parseCookies(text, format) {
  const fmt = format || (text.trim().startsWith('[') || text.trim().startsWith('{') ? 'json' : 'netscape');
  return fmt === 'json' ? fromJson(text) : fromNetscape(text);
}
