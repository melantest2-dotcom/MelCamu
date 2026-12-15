import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './paths.js';
import { profileBookmarks } from './presets.js';

/**
 * Complemento interno que identifica la ventana de cada perfil: pone «[Nombre]» delante del título
 * de la ventana (barra de tareas) y pinta el marco con el color del perfil. Solo toca la interfaz
 * del navegador; las páginas web no pueden verlo (no expone recursos accesibles desde la web).
 */
export function writeIdentityAddon(profile, { maxSize = null } = {}) {
  const dir = path.join(dataDir(), 'runtime', profile.id, 'identity');
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    manifest_version: 2,
    name: 'MelCamu7 identity',
    version: '1.0',
    browser_specific_settings: { gecko: { id: 'identity@melcamu7.local' } },
    permissions: ['theme', 'bookmarks', 'storage'],
    background: { scripts: ['background.js'] },
  };
  const color = /^#[0-9a-f]{6}$/i.test(profile.color || '') ? profile.color : '#4f7cff';
  const settings = {
    title: `[${profile.name}] `,
    color,
    text: readableText(color),
    max: maxSize,
    bookmarks: profileBookmarks(profile),
  };
  const script = `const S = ${JSON.stringify(settings)};
const mark = (w) => {
  browser.windows.update(w.id, { titlePreface: S.title }).catch(() => {});
  // Que la ventana quepa en la pantalla real y en la de la huella.
  if (S.max && w.state === 'normal' && (w.width > S.max.width || w.height > S.max.height)) {
    browser.windows.update(w.id, { width: Math.min(w.width, S.max.width), height: Math.min(w.height, S.max.height), left: 0, top: 0 }).catch(() => {});
  }
};
browser.windows.getAll().then((ws) => ws.forEach(mark));
browser.windows.onCreated.addListener(mark);
browser.theme.update({ colors: {
  frame: S.color, frame_inactive: S.color, tab_background_text: S.text,
  toolbar: '#f9f9fb', toolbar_text: '#15141a', tab_selected: '#f9f9fb', tab_text: '#15141a'
} });
// Barra de marcadores: la lista del perfil en MelCamu7 manda. Se quitan los que MelCamu7 puso y ya
// no están en la lista, se añaden los nuevos y se actualizan los títulos. Los marcadores que la
// persona crea a mano en el navegador no se tocan.
(async () => {
  const { managed = {} } = await browser.storage.local.get('managed'); // url -> id del marcador
  const wanted = new Map(S.bookmarks.map((b) => [b.url, b.title]));
  const next = {};
  for (const [url, id] of Object.entries(managed)) {
    if (!wanted.has(url)) await browser.bookmarks.remove(id).catch(() => {});
  }
  for (const [index, b] of S.bookmarks.entries()) {
    let id = managed[b.url];
    const node = id ? (await browser.bookmarks.get(id).catch(() => []))[0] : null;
    if (node) {
      if (node.title !== b.title) await browser.bookmarks.update(id, { title: b.title }).catch(() => {});
      await browser.bookmarks.move(id, { parentId: 'toolbar_____', index }).catch(() => {});
    } else {
      const created = await browser.bookmarks.create({ parentId: 'toolbar_____', title: b.title, url: b.url, index }).catch(() => null);
      id = created?.id;
    }
    if (id) next[b.url] = id;
  }
  await browser.storage.local.set({ managed: next });
})().catch(() => {});
`;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, 'background.js'), script);
  return dir;
}

/**
 * Estilos de la ventana del perfil (chrome/userChrome.css de su carpeta): el nombre en una etiqueta
 * del color del perfil al inicio de la barra de pestañas y el botón «+» junto a las pestañas como en
 * un Firefox normal (Camoufox lo deja en la barra de herramientas). Camoufox no carga userChrome.css
 * por sí solo; lo carga el código que se añade a camoufox.cfg (ver browser.js). Solo afecta a la interfaz del
 * navegador, nunca a las páginas.
 */
export function writeIdentityChrome(profile, userDataDir) {
  const dir = path.join(userDataDir, 'chrome');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'userChrome.css'), `/* MelCamu7: se reescribe en cada apertura */
${identityCss(profile)}`);
}

/** CSS de la etiqueta con el nombre y del botón «+». */
export function identityCss(profile) {
  const color = /^#[0-9a-f]{6}$/i.test(profile.color || '') ? profile.color : '#4f7cff';
  const name = cssString(String(profile.name || 'Perfil').slice(0, 40));
  return `#TabsToolbar-customization-target::before {
  content: ${name};
  align-self: center;
  flex-shrink: 0;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-inline: 6px 4px;
  padding: 3px 10px 3px 8px;
  border-radius: 6px;
  border-inline-start: 4px solid ${color};
  background: #ffffff;
  color: #15141a;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.15);
  font-weight: 600;
  font-size: 12px;
}
#tabs-newtab-button { display: flex !important; }
#nav-bar #new-tab-button { display: none !important; }
#personal-toolbar-empty-description { display: none !important; }
`;
}


/** Negro o blanco según cuál se lee mejor sobre el color. */
export function readableText(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#15141a' : '#ffffff';
}

function cssString(s) {
  return `"${s.replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ')}"`;
}
