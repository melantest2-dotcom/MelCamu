/**
 * Extensiones recomendadas (todas de addons.mozilla.org, la tienda oficial de Firefox). Se instalan
 * desde allí con un clic; el nombre y la versión se leen del propio complemento al instalarlo.
 * Los «Pixel Helper» de Meta y TikTok no existen para Firefox, por eso no están.
 */
export const CATALOG = [
  { slug: 'adblock-plus', name: 'Adblock Plus', category: 'blockers', desc: 'Bloquea anuncios y ventanas emergentes. El más usado en Firefox.' },
  { slug: 'adguard-adblocker', name: 'AdGuard AdBlocker', category: 'blockers', desc: 'Bloquea anuncios, rastreadores y sitios maliciosos.' },
  { slug: 'ghostery', name: 'Ghostery', category: 'blockers', desc: 'Bloquea anuncios y rastreadores, y muestra quién te sigue.' },
  { slug: 'privacy-badger17', name: 'Privacy Badger', category: 'blockers', desc: 'Aprende solo qué rastreadores bloquear (de la EFF).' },
  { slug: 'cookie-editor', name: 'Cookie-Editor', category: 'ads', desc: 'Ver, editar, importar y exportar cookies de la cuenta.' },
  { slug: 'auth-helper', name: 'Authenticator', category: 'ads', desc: 'Códigos de verificación en dos pasos (2FA) dentro del perfil.' },
  { slug: 'bitwarden-password-manager', name: 'Bitwarden', category: 'ads', desc: 'Gestor de contraseñas para las cuentas de cada perfil.' },
  { slug: 'wappalyzer', name: 'Wappalyzer', category: 'ads', desc: 'Muestra con qué está hecha una web (tienda, píxeles, analítica).' },
  { slug: 'vidiq-vision-youtube', name: 'vidIQ Vision', category: 'ads', desc: 'Estadísticas y SEO de videos y canales de YouTube.' },
  { slug: 'video-downloadhelper', name: 'Video DownloadHelper', category: 'tools', desc: 'Descarga videos de las páginas (por ejemplo, de anuncios).' },
  { slug: 'to-google-translate', name: 'To Google Translate', category: 'tools', desc: 'Traduce el texto seleccionado con Google Translate.' },
  { slug: 'darkreader', name: 'Dark Reader', category: 'tools', desc: 'Modo oscuro para cualquier página.' },
];

const AMO_PAGE = /^https:\/\/addons\.mozilla\.org\/(?:[a-z-]+\/)?(?:firefox|android)\/addon\/([^/?#]+)/i;

/**
 * Convierte lo que escribió la persona en la dirección del .xpi a descargar:
 *   - un nombre del catálogo o de addons.mozilla.org («cookie-editor»),
 *   - la página de la extensión en addons.mozilla.org,
 *   - o un enlace https directo a un archivo .xpi.
 */
export async function resolveXpiUrl(input, fetchImpl = fetch) {
  const text = String(input || '').trim();
  if (!text) throw new Error('Escribe la dirección de la extensión');
  let slug = null;
  const page = text.match(AMO_PAGE);
  if (page) slug = decodeURIComponent(page[1]);
  else if (/^[a-z0-9][a-z0-9_-]*$/i.test(text)) slug = text;
  if (slug) {
    const r = await fetchImpl(`https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/`);
    if (!r.ok) throw new Error(`No se encontró «${slug}» en addons.mozilla.org`);
    const info = await r.json();
    const url = info?.current_version?.file?.url;
    if (!url) throw new Error(`«${slug}» no tiene una versión para Firefox`);
    return { url, slug };
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error('No es una dirección válida');
  }
  if (parsed.protocol !== 'https:') throw new Error('La dirección debe empezar por https://');
  return { url: parsed.href, slug: null };
}

/** Descarga el .xpi con límite de tamaño y de tiempo. */
export async function downloadXpi(url, { fetchImpl = fetch, maxBytes = 50 * 1024 * 1024, timeoutMs = 60000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { signal: ctrl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`No se pudo descargar la extensión (HTTP ${r.status})`);
    const declared = Number(r.headers?.get?.('content-length') || 0);
    if (declared > maxBytes) throw new Error('El archivo supera 50 MB');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('El archivo supera 50 MB');
    return buf;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('La descarga tardó demasiado');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
