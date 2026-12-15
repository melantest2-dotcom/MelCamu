/** Íconos de línea (24×24, trazo actual). Decorativos: llevan aria-hidden. */
const PATHS = {
  home: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h5v-5.5h3V20h5V9.5',
  profiles: 'M12 3 3 7.5l9 4.5 9-4.5L12 3Zm-9 9 9 4.5 9-4.5M3 16.5 12 21l9-4.5',
  proxies: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0 0c2.5-2.4 3.8-5.4 3.8-9S14.5 5.4 12 3m0 18c-2.5-2.4-3.8-5.4-3.8-9S9.5 5.4 12 3M3.5 9h17M3.5 15h17',
  extensions: 'M9 4.5a2 2 0 1 1 4 0V6h3.5a1 1 0 0 1 1 1v3.5H19a2 2 0 1 1 0 4h-1.5V18a1 1 0 0 1-1 1H13v-1.5a2 2 0 1 0-4 0V19H5.5a1 1 0 0 1-1-1v-3.5H6a2 2 0 1 0 0-4H4.5V7a1 1 0 0 1 1-1H9V4.5Z',
  trash: 'M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5',
  activity: 'M3 12h4l2.5-6 5 12 2.5-6h4',
  team: 'M7 18.5h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5Z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.3l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2.2-1.3L14.4 3h-4l-.4 2.4a7.6 7.6 0 0 0-2.2 1.3l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.6l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2.2 1.3l.4 2.4h4l.4-2.4a7.6 7.6 0 0 0 2.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3Z',
  plus: 'M12 5v14M5 12h14',
  layersPlus: 'M12 3 3 7.5l9 4.5 9-4.5L12 3ZM3 12l9 4.5 3-1.5M3 16.5 12 21l3-1.5M19 14v6M16 17h6',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4.5 4.5',
  play: 'M8 5.5v13l10-6.5-10-6.5Z',
  stop: 'M7 7h10v10H7z',
  bolt: 'M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.4A6 6 0 0 1 21 20',
  window: 'M3.5 5h17v14h-17zM3.5 9h17M6.5 7h.01M9 7h.01',
  facebook: 'M14 8h3V4.5h-3a4 4 0 0 0-4 4V11H7.5v3.5H10V21h3.5v-6.5H16l.5-3.5h-3V8.5A.5.5 0 0 1 14 8Z',
  shield: 'M12 3 4.5 6v5.5c0 4.5 3.2 8.3 7.5 9.5 4.3-1.2 7.5-5 7.5-9.5V6L12 3Z',
  download: 'M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14',
  upload: 'M12 15.5V4.5m0 0L7.5 9M12 4.5 16.5 9M5 19.5h14',
};

export function Icon({ name, size = 18, className = '' }) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Logotipo: una «M» con degradado azul. */
export function Logo({ size = 34 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id="mc-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7cc4ff" />
          <stop offset="1" stopColor="#1f6bff" />
        </linearGradient>
      </defs>
      <path d="M6 38V12.5c0-2.6 3.2-3.8 4.9-1.8L24 26l13.1-15.3c1.7-2 4.9-.8 4.9 1.8V38" fill="none" stroke="url(#mc-logo)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Marca del perfil en las listas: el logotipo de la plataforma de su uso (Facebook, TikTok…) o, si es
 * de uso general, el punto con su color. Sale del uso del perfil, así que cambia si cambias el uso.
 */
export function ProfileMark({ profile, size = 18 }) {
  const Logo = PLATFORM_LOGOS[profile.purpose];
  if (!Logo) return <span className="dot" style={{ background: profile.color }} />;
  return (
    <span className="platform-logo" title={PLATFORM_NAMES[profile.purpose]}>
      <Logo size={size} />
    </span>
  );
}

const PLATFORM_NAMES = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', x: 'X' };

const PLATFORM_LOGOS = {
  facebook: ({ size }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="#1877F2" />
      <path d="M13.4 24v-8.6h2.9l.4-3.4h-3.3V9.9c0-1 .3-1.6 1.7-1.6h1.8V5.2c-.3 0-1.4-.1-2.6-.1-2.6 0-4.3 1.6-4.3 4.4V12H7v3.4h3V24h3.4Z" fill="#fff" />
    </svg>
  ),
  instagram: ({ size }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <radialGradient id="mc-ig" cx="0.3" cy="1.05" r="1.2">
          <stop offset="0" stopColor="#FFD776" />
          <stop offset=".35" stopColor="#F56040" />
          <stop offset=".65" stopColor="#C13584" />
          <stop offset="1" stopColor="#5851DB" />
        </radialGradient>
      </defs>
      <rect width="24" height="24" rx="6.5" fill="url(#mc-ig)" />
      <rect x="5.5" y="5.5" width="13" height="13" rx="4" fill="none" stroke="#fff" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" strokeWidth="1.8" />
      <circle cx="16.1" cy="7.9" r="1" fill="#fff" />
    </svg>
  ),
  tiktok: ({ size }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill="#000" />
      <path d="M15.6 5h-2.5v9.3a2.2 2.2 0 1 1-2.2-2.2v-2.6a4.8 4.8 0 1 0 4.7 4.8V9.6a6 6 0 0 0 3.4 1.1V8.2A3.4 3.4 0 0 1 15.6 5Z" fill="#25F4EE" transform="translate(-.6 -.5)" />
      <path d="M15.6 5h-2.5v9.3a2.2 2.2 0 1 1-2.2-2.2v-2.6a4.8 4.8 0 1 0 4.7 4.8V9.6a6 6 0 0 0 3.4 1.1V8.2A3.4 3.4 0 0 1 15.6 5Z" fill="#FE2C55" transform="translate(.6 .5)" />
      <path d="M15.6 5h-2.5v9.3a2.2 2.2 0 1 1-2.2-2.2v-2.6a4.8 4.8 0 1 0 4.7 4.8V9.6a6 6 0 0 0 3.4 1.1V8.2A3.4 3.4 0 0 1 15.6 5Z" fill="#fff" />
    </svg>
  ),
  youtube: ({ size }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="0.5" y="4" width="23" height="16" rx="4.5" fill="#FF0000" />
      <path d="M9.7 8.4v7.2l6.2-3.6-6.2-3.6Z" fill="#fff" />
    </svg>
  ),
  x: ({ size }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill="#000" stroke="#3a3a3a" />
      <path d="M13.3 10.9 18.2 5.3h-1.2l-4.2 4.8-3.4-4.8H5.5l5.1 7.4-5.1 5.9h1.2l4.5-5.1 3.6 5.1h3.9l-5.4-7.7Zm-1.6 1.8-.5-.7-4.1-5.8h1.8l3.3 4.7.5.7 4.3 6.1h-1.8l-3.5-5Z" fill="#fff" />
    </svg>
  ),
};
