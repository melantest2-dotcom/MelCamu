/** Cliente HTTP de MelCamu7 Cloud. */
export class CloudClient {
  constructor(baseUrl, token = null) {
    const url = new URL(baseUrl);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local) throw new Error('El servidor de la nube debe usar https://');
    this.base = url.origin;
    this.token = token;
  }

  async #req(method, path, { json, binary } = {}) {
    const headers = {};
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    let body;
    if (json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (binary) {
      headers['content-type'] = 'application/octet-stream';
      body = binary;
    }
    let res;
    try {
      res = await fetch(this.base + path, { method, headers, body, signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      throw Object.assign(new Error(`No se pudo conectar con la nube (${e.cause?.code || e.message})`), { status: 503 });
    }
    if (res.headers.get('content-type')?.includes('application/octet-stream') && res.ok) {
      return Buffer.from(await res.arrayBuffer());
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Error ${res.status} de la nube`);
      Object.assign(err, { status: res.status, data });
      throw err;
    }
    return data;
  }

  get = (p) => this.#req('GET', p);
  post = (p, json = {}) => this.#req('POST', p, { json });
  patch = (p, json = {}) => this.#req('PATCH', p, { json });
  put = (p, json = {}) => this.#req('PUT', p, { json });
  del = (p) => this.#req('DELETE', p);
  putBinary = (p, buf) => this.#req('PUT', p, { binary: buf });
  getBinary = (p) => this.#req('GET', p);
}
