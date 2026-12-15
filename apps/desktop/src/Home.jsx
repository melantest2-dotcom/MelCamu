import { useMemo, useState } from 'react';
import { api } from './api.js';
import { useI18n } from './i18n.js';
import { useAction, StatusBadge, formatDate } from './ui.jsx';
import { Icon, ProfileMark } from './icons.jsx';
import { ExportDialog, ImportDialog } from './Backup.jsx';

const RECENT = 6;

/** Pantalla de inicio: cifras reales, perfiles recientes y accesos rápidos. */
export function Home({ profiles, proxies, cloud, space, workspace, go, reload }) {
  const { t, lang } = useI18n();
  const run = useAction();
  const [q, setQ] = useState('');
  const [pending, setPending] = useState(new Set());
  const [backup, setBackup] = useState(null); // 'export' | 'import'

  const running = profiles.filter((p) => p.status === 'running').length;
  const social = profiles.filter((p) => p.purpose && p.purpose !== 'general').length;
  const proxiesTested = proxies.filter((p) => p.status).length;
  const proxiesOk = proxies.filter((p) => p.status?.ok).length;
  const proxyById = useMemo(() => Object.fromEntries(proxies.map((p) => [p.id, p])), [proxies]);
  const recent = useMemo(
    () =>
      [...profiles]
        .sort((a, b) => (b.status === 'running') - (a.status === 'running') || String(b.lastOpenedAt || b.createdAt || '').localeCompare(String(a.lastOpenedAt || a.createdAt || '')))
        .slice(0, RECENT),
    [profiles],
  );

  const toggle = async (p) => {
    setPending((s) => new Set(s).add(p.id));
    await run(() => (p.status === 'running' ? api.stop(p.id) : api.start(p.id)));
    setPending((s) => {
      const n = new Set(s);
      n.delete(p.id);
      return n;
    });
    reload();
  };

  const stats = [
    { icon: 'users', value: profiles.length, label: t('home.statProfiles') },
    { icon: 'window', value: running, label: t('home.statRunning'), live: running > 0 },
    { icon: 'proxies', value: proxies.length, label: t('home.statProxies'), sub: proxiesTested ? t('home.statProxiesOk', { n: proxiesOk, total: proxiesTested }) : proxies.length ? t('home.statProxiesUntested') : null },
    { icon: 'facebook', value: social, label: t('home.statSocial') },
  ];
  const actions = [
    { icon: 'plus', label: t('home.actNew'), onClick: () => go('profiles', { kind: 'new' }) },
    { icon: 'layersPlus', label: t('home.actBulk'), onClick: () => go('profiles', { kind: 'bulk' }) },
    { icon: 'proxies', label: t('home.actProxies'), onClick: () => go('proxies') },
    { icon: 'extensions', label: t('home.actExtensions'), onClick: () => go('extensions') },
    { icon: 'download', label: t('home.actImport'), onClick: () => setBackup('import') },
    { icon: 'upload', label: t('home.actExport'), onClick: () => setBackup('export') },
  ];

  return (
    <section className="view home">
      <header className="hero">
        <div>
          <h1>
            {t('home.hello')} <span className="grad-text">MelCamu7</span>
          </h1>
          <p className="hero-sub">{t('home.subtitle')}</p>
          <form
            className="hero-search"
            onSubmit={(e) => {
              e.preventDefault();
              go('profiles', { kind: 'search', q });
            }}
          >
            <Icon name="search" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('home.search')} aria-label={t('home.search')} />
          </form>
        </div>
      </header>

      <div className="stats">
        {stats.map((s) => (
          <div key={s.label} className="stat glass">
            <span className="stat-icon">
              <Icon name={s.icon} size={22} />
            </span>
            <div>
              <div className="stat-value">
                {s.value}
                {s.live && <span className="live-dot" />}
              </div>
              <div className="stat-label">{s.label}</div>
              {s.sub && <div className="stat-sub">{s.sub}</div>}
            </div>
          </div>
        ))}
      </div>

      <div className="home-grid">
        <div className="glass panel">
          <div className="panel-head">
            <h2>{t('home.recent')}</h2>
            <button className="btn btn-primary" onClick={() => go('profiles', { kind: 'new' })}>
              <Icon name="plus" size={16} /> {t('profiles.new')}
            </button>
          </div>
          {recent.length === 0 ? (
            <div className="empty">{t('profiles.empty')}</div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t('col.name')}</th>
                  <th>{t('col.status')}</th>
                  <th>{t('col.proxy')}</th>
                  <th>{t('col.lastOpened')}</th>
                  <th className="col-actions" />
                </tr>
              </thead>
              <tbody>
                {recent.map((p) => {
                  const px = p.proxy || (p.proxyId ? proxyById[p.proxyId] : null);
                  const busy = pending.has(p.id) || p.status === 'syncing' || p.status === 'starting';
                  return (
                    <tr key={p.id}>
                      <td>
                        <button className="link name-cell" onClick={() => go('profiles', { kind: 'search', q: p.name })}>
                          <ProfileMark profile={p} />
                          {p.name}
                          {p.tags.map((tag) => (
                            <span key={tag} className="tag">
                              {tag}
                            </span>
                          ))}
                        </button>
                      </td>
                      <td>
                        <StatusBadge status={pending.has(p.id) && p.status === 'stopped' ? 'starting' : p.status} t={t} />
                      </td>
                      <td className="mono small">
                        {px ? (
                          <>
                            {px.status?.country && <span className="country">{px.status.country}</span>} {px.host}
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="muted small">{p.lastOpenedAt ? formatDate(p.lastOpenedAt, lang) : t('common.never')}</td>
                      <td className="col-actions">
                        <button
                          className={`round-btn ${p.status === 'running' ? 'is-stop' : ''}`}
                          disabled={busy}
                          onClick={() => toggle(p)}
                          title={p.status === 'running' ? t('action.stop') : t('action.start')}
                          aria-label={`${p.status === 'running' ? t('action.stop') : t('action.start')} ${p.name}`}
                        >
                          <Icon name={p.status === 'running' ? 'stop' : 'play'} size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {profiles.length > RECENT && (
            <button className="link see-all" onClick={() => go('profiles')}>
              {t('home.seeAll', { n: profiles.length })} →
            </button>
          )}
        </div>

        <div className="home-side">
          <div className="glass panel">
            <div className="panel-head">
              <h2>
                <Icon name="bolt" /> {t('home.quick')}
              </h2>
            </div>
            <div className="quick-grid">
              {actions.map((a) => (
                <button key={a.label} className="quick" onClick={a.onClick}>
                  <Icon name={a.icon} size={24} />
                  <span>{a.label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="glass panel space-card">
            <Icon name={space === 'local' ? 'shield' : 'team'} size={40} className="space-icon" />
            <h3>{space === 'local' ? t('home.spaceLocal') : workspace?.name}</h3>
            <p className="muted small">{space === 'local' ? t('home.spaceLocalHelp') : t('home.spaceCloudHelp')}</p>
            <button className="btn btn-ghost-blue" onClick={() => go('team')}>
              {cloud?.connected ? `☁ ${cloud.email}` : t('home.connectCloud')}
            </button>
          </div>
        </div>
      </div>
      {backup === 'export' && <ExportDialog onClose={() => setBackup(null)} />}
      {backup === 'import' && <ImportDialog onClose={() => setBackup(null)} onDone={reload} />}
    </section>
  );
}
