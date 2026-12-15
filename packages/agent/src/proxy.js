import { publicIP } from 'camoufox-js/dist/ip.js';
import { getGeolocation } from 'camoufox-js/dist/locale.js';

export const PROXY_TYPES = ['http', 'https', 'socks5'];

/**
 * Lee un proxy escrito en cualquiera de los formatos comunes:
 *   tipo://usuario:clave@host:puerto
 *   usuario:clave@host:puerto
 *   host:puerto:usuario:clave
 *   host:puerto
 * `defaultType` se usa cuando la línea no dice el tipo.
 */
export function parseProxy(line, defaultType = 'http') {
  let text = line.trim();
  if (!text) return null;
  let type = defaultType;
  const scheme = text.match(/^([a-z0-9]+):\/\//i);
  if (scheme) {
    type = scheme[1].toLowerCase();
    if (type === 'socks' || type === 'socks5h') type = 'socks5';
    text = text.slice(scheme[0].length);
  }
  if (!PROXY_TYPES.includes(type)) throw new Error(`Tipo de proxy no soportado: ${type}`);

  let host, port, username, password;
  const at = text.lastIndexOf('@');
  if (at !== -1) {
    const cred = text.slice(0, at);
    const sep = cred.indexOf(':');
    username = decodeURIComponent(sep === -1 ? cred : cred.slice(0, sep));
    password = sep === -1 ? '' : decodeURIComponent(cred.slice(sep + 1));
    [host, port] = splitHostPort(text.slice(at + 1));
  } else {
    const parts = text.split(':');
    if (parts.length === 2) [host, port] = parts;
    else if (parts.length >= 4) {
      [host, port, username] = parts;
      password = parts.slice(3).join(':');
    } else throw new Error(`Formato de proxy no reconocido: ${line.trim()}`);
  }
  const portNum = Number(port);
  if (!host || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error(`Host o puerto inválido: ${line.trim()}`);
  }
  return { type, host, port: portNum, username: username || '', password: password || '' };
}

function splitHostPort(s) {
  const i = s.lastIndexOf(':');
  if (i === -1) return [s, ''];
  return [s.slice(0, i), s.slice(i + 1)];
}

/** Lee una lista de proxies, una por línea. Devuelve los válidos y los errores por línea. */
export function parseProxyList(text, defaultType = 'http') {
  const proxies = [];
  const errors = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.trim().startsWith('#')) return;
    try {
      proxies.push(parseProxy(line, defaultType));
    } catch (e) {
      errors.push({ line: i + 1, error: e.message });
    }
  });
  return { proxies, errors };
}

export function proxyUrl(p, { withAuth = true } = {}) {
  const auth =
    withAuth && p.username ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password)}@` : '';
  return `${p.type}://${auth}${p.host}:${p.port}`;
}

/** Formato que entiende Playwright para lanzar el navegador. */
export function playwrightProxy(p) {
  return {
    server: `${p.type}://${p.host}:${p.port}`,
    ...(p.username ? { username: p.username, password: p.password } : {}),
  };
}

/** Comprueba que el proxy responde y averigua su IP de salida, país y zona horaria. */
export async function checkProxy(p) {
  const started = Date.now();
  try {
    const ip = await publicIP(proxyUrl(p));
    const latencyMs = Date.now() - started;
    let country, timezone;
    try {
      const geo = await getGeolocation(ip);
      country = geo.locale?.region;
      timezone = geo.timezone;
    } catch {
      /* la base GeoIP puede no tener esa IP */
    }
    return { ok: true, ip, country, timezone, latencyMs, checkedAt: new Date().toISOString() };
  } catch (e) {
    return { ok: false, error: e.message, checkedAt: new Date().toISOString() };
  }
}

/** Vista del proxy sin la contraseña, para listados. */
export function publicProxy(p) {
  const { password, ...rest } = p;
  return { ...rest, hasPassword: Boolean(password) };
}
