import { ensureCamoufoxInstalled } from 'camoufox-js/dist/pkgman.js';

/**
 * Camoufox (el navegador de los perfiles) no viene con el instalador: la primera vez hay que
 * descargarlo (cientos de MB). Antes, eso pasaba en silencio al crear el primer perfil y la app
 * parecía colgada. Ahora se descarga al arrancar el agente y la interfaz muestra su estado.
 *
 * Estados: 'installing' | 'ready' | 'error'.
 */
let state = { status: 'installing', error: null, startedAt: Date.now() };
let pending = null;

export function browserState() {
  return state;
}

/** Espera a que Camoufox esté instalado (lo descarga si hace falta). Varias llamadas comparten la descarga. */
export function ensureBrowser() {
  if (state.status === 'ready') return Promise.resolve();
  if (!pending) {
    state = { status: 'installing', error: null, startedAt: Date.now() };
    pending = ensureCamoufoxInstalled()
      .then(() => {
        state = { status: 'ready', error: null, startedAt: null };
      })
      .catch((e) => {
        state = { status: 'error', error: e?.message || String(e), startedAt: null };
        throw e;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}
