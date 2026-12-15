/**
 * Usos de perfil: cada uno trae una barra de marcadores con los sitios que más se usan para esa
 * plataforma y decide si se carga uBlock Origin (los administradores de anuncios fallan con él).
 * Al elegir un uso en la app se copian sus marcadores al perfil, y desde ahí se pueden editar.
 */
export const PRESETS = {
  general: { adblock: true, bookmarks: [] },
  facebook: {
    adblock: false,
    bookmarks: [
      { title: 'Facebook', url: 'https://www.facebook.com/' },
      { title: 'BM', url: 'https://business.facebook.com/' },
      { title: 'CP', url: 'https://adsmanager.facebook.com/adsmanager/' },
      { title: 'Fans', url: 'https://www.facebook.com/pages/?category=your_pages' },
      { title: 'Pagos', url: 'https://business.facebook.com/billing_hub/payment_settings' },
      { title: 'Calidad', url: 'https://www.facebook.com/accountquality' },
    ],
  },
  instagram: {
    adblock: false,
    bookmarks: [
      { title: 'Instagram', url: 'https://www.instagram.com/' },
      { title: 'Mensajes', url: 'https://www.instagram.com/direct/inbox/' },
      { title: 'Business Suite', url: 'https://business.facebook.com/latest/home' },
      { title: 'CP', url: 'https://adsmanager.facebook.com/adsmanager/' },
      { title: 'Calidad', url: 'https://www.facebook.com/accountquality' },
    ],
  },
  tiktok: {
    adblock: false,
    bookmarks: [
      { title: 'TikTok', url: 'https://www.tiktok.com/' },
      { title: 'TikTok Studio', url: 'https://www.tiktok.com/tiktokstudio' },
      { title: 'TikTok Ads', url: 'https://ads.tiktok.com/' },
      { title: 'Business Center', url: 'https://business.tiktok.com/' },
      { title: 'TikTok Shop', url: 'https://seller.tiktok.com/' },
    ],
  },
  youtube: {
    adblock: true,
    bookmarks: [
      { title: 'YouTube', url: 'https://www.youtube.com/' },
      { title: 'YouTube Studio', url: 'https://studio.youtube.com/' },
      { title: 'Gmail', url: 'https://mail.google.com/' },
      { title: 'Google Drive', url: 'https://drive.google.com/' },
    ],
  },
  x: {
    adblock: true,
    bookmarks: [
      { title: 'X', url: 'https://x.com/home' },
      { title: 'Mensajes', url: 'https://x.com/messages' },
      { title: 'Notificaciones', url: 'https://x.com/notifications' },
      { title: 'X Ads', url: 'https://ads.x.com/' },
    ],
  },
};

export const PURPOSES = Object.keys(PRESETS);
export const MAX_BOOKMARKS = 40;

export const cleanPurpose = (v) => (PURPOSES.includes(v) ? v : 'general');

/** Marcadores válidos: título (o el dominio) y dirección http(s). Descarta el resto. */
export function cleanBookmarks(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const b of list) {
    let url = String(b?.url || '').trim();
    if (!url) continue;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) continue;
    const title = String(b?.title || '').trim().slice(0, 60) || parsed.hostname.replace(/^www\./, '');
    out.push({ title, url: parsed.href });
    if (out.length >= MAX_BOOKMARKS) break;
  }
  return out;
}

/** Marcadores del perfil (los perfiles creados antes de poder editarlos usan los de su uso). */
export const profileBookmarks = (p) => (Array.isArray(p.bookmarks) ? p.bookmarks : PRESETS[cleanPurpose(p.purpose)].bookmarks);

/** ¿Se carga uBlock Origin? Por defecto, lo que diga su uso. */
export const profileAdblock = (p) => (typeof p.adblock === 'boolean' ? p.adblock : PRESETS[cleanPurpose(p.purpose)].adblock);
