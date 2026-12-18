import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, connect, folderApi } from './api.js';
import { I18n, translator, useI18n } from './i18n.js';
import { ToastProvider, PromptProvider, useAction, usePrompt } from './ui.jsx';
import { Profiles } from './Profiles.jsx';
import { Proxies, Trash, Activity, Settings, Extensions } from './Views.jsx';
import { Team } from './Cloud.jsx';
import { Home } from './Home.jsx';
import { Icon, Logo } from './icons.jsx';

const NAV = ['home', 'profiles', 'proxies', 'extensions', 'trash', 'activity', 'team', 'settings'];
const CLOUD_REFRESH_MS = 15000;

export function App() {
  const [lang, setLangState] = useState(() => localStorage.getItem('lang') || 'es');
  const setLang = (l) => {
    localStorage.setItem('lang', l);
    document.documentElement.lang = l;
    setLangState(l);
  };
  const i18n = useMemo(() => ({ t: translator(lang), lang, setLang }), [lang]);
  return (
    <I18n.Provider value={i18n}>
      <ToastProvider>
        <PromptProvider>
          <Main />
        </PromptProvider>
      </ToastProvider>
    </I18n.Provider>
  );
}

function Main() {
  const { t } = useI18n();
  const run = useAction();
  const ask = usePrompt();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(null);
  const [agentDown, setAgentDown] = useState(false);
  const [browser, setBrowser] = useState(null); // estado de Camoufox: installing | ready | error
  const [diag, setDiag] = useState(null); // resultado del diagnóstico de conexión al arrancar
  const [view, setView] = useState('home');
  const [intent, setIntent] = useState(null); // pedido de Inicio a Perfiles: nuevo, lote o búsqueda
  const go = (v, i = null) => {
    setIntent(i ? { ...i, at: Date.now() } : null);
    setView(v);
  };
  const [space, setSpaceState] = useState(() => localStorage.getItem('space') || 'local');
  const [folderFilter, setFolderFilter] = useState('');
  const [profiles, setProfiles] = useState([]);
  const [folders, setFolders] = useState([]);
  const [proxies, setProxies] = useState([]);
  const [extensions, setExtensions] = useState([]);
  const [cloud, setCloud] = useState(null);
  const [workspaces, setWorkspaces] = useState([]);
  const spaceRef = useRef(space);
  spaceRef.current = space;

  const setSpace = (s) => {
    localStorage.setItem('space', s);
    setFolderFilter('');
    setSpaceState(s);
  };
  const workspace = workspaces.find((w) => w.id === space) || null;

  const reloadFolders = useCallback(async () => {
    try {
      setFolders(await folderApi(spaceRef.current).list());
    } catch (e) {
      setFolders([]);
    }
  }, []);

  const reloadProfiles = useCallback(async () => {
    setProfiles(await api.profiles({ workspace: spaceRef.current }));
  }, []);

  /** Trae de la nube la lista del espacio (incluye quién tiene abierto cada perfil). */
  const pull = useCallback(async () => {
    if (spaceRef.current === 'local') return;
    try {
      setProfiles(await api.pull(spaceRef.current));
    } catch {
      /* sin conexión: se muestran los datos locales */
    }
  }, []);

  const reload = useCallback(async () => {
    try {
      const [x, e] = await Promise.all([api.proxies(), api.extensions()]);
      setProxies(x);
      setExtensions(e);
      await Promise.all([reloadProfiles(), reloadFolders()]);
    } catch (e) {
      setError(e.message);
    }
  }, [reloadProfiles, reloadFolders]);

  const reloadCloud = useCallback(async () => {
    const st = await api.cloudStatus().catch(() => ({ connected: false }));
    setCloud(st);
    if (st.connected) {
      const list = await api.workspaces().catch(() => []);
      setWorkspaces(list);
      if (spaceRef.current !== 'local' && !list.some((w) => w.id === spaceRef.current)) setSpace('local');
    } else {
      setWorkspaces([]);
      if (spaceRef.current !== 'local') setSpace('local');
    }
  }, []);

  useEffect(() => {
    connect()
      .then(async () => {
        setReady(true);
        await reloadCloud();
        await reload();
      })
      .catch((e) => setError(e.message));
    window.melcamu.onAgentExit(() => setAgentDown(true));
  }, [reload, reloadCloud]);

  // Camoufox se descarga la primera vez: se muestra su estado hasta que esté listo.
  const diagDone = useRef(false);
  useEffect(() => {
    if (!ready) return;
    let timer;
    const poll = () =>
      api
        .browser()
        .then((b) => {
          setBrowser(b);
          if (b.status !== 'ready') timer = setTimeout(poll, 3000);
          else if (!diagDone.current) {
            // Una vez listo el navegador, se comprueba la conexión (y se descarga GeoIP si falta).
            diagDone.current = true;
            api.diagnostics().then(setDiag).catch(() => {});
          }
        })
        .catch(() => {
          timer = setTimeout(poll, 3000);
        });
    poll();
    return () => clearTimeout(timer);
  }, [ready]);

  // Al cambiar de espacio: carpetas y perfiles de ese espacio.
  useEffect(() => {
    if (!ready) return;
    reloadFolders();
    reloadProfiles().then(pull);
  }, [space, ready]);

  // Estado de las ventanas cada 2 s (cambia fuera de la app) y lista de la nube cada 15 s.
  useEffect(() => {
    if (!ready) return;
    const local = setInterval(() => reloadProfiles().catch(() => {}), 2000);
    const remote = setInterval(pull, CLOUD_REFRESH_MS);
    return () => {
      clearInterval(local);
      clearInterval(remote);
    };
  }, [ready]);

  const counts = useMemo(() => {
    const c = { all: profiles.length, none: 0 };
    for (const p of profiles) {
      if (p.folderId) c[p.folderId] = (c[p.folderId] || 0) + 1;
      else c.none++;
    }
    return c;
  }, [profiles]);
  const runningCount = profiles.filter((p) => p.status === 'running').length;
  const canManageFolders = space === 'local' || workspace?.role === 'owner';

  const newFolder = async () => {
    const name = await ask(t('folders.namePrompt'));
    if (!name?.trim()) return;
    const f = await run(() => folderApi(space).create(name));
    if (f) {
      await reloadFolders();
      setFolderFilter(f.id);
      setView('profiles');
    }
  };
  const folderMenu = async (f) => {
    if (!canManageFolders) return;
    const name = await ask(t('folders.namePrompt'), f.name);
    if (name === null) return;
    if (!name.trim()) {
      if (confirm(t('folders.deleteConfirm'))) {
        await run(() => folderApi(space).remove(f.id));
        if (folderFilter === f.id) setFolderFilter('');
      }
    } else await run(() => folderApi(space).rename(f.id, name));
    reload();
  };

  if (error && !ready) return <div className="boot boot-error">{error}</div>;
  if (!ready)
    return (
      <div className="boot">
        <Logo size={56} />
      </div>
    );

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <span>
            Mel<span className="grad-text">Camu7</span>
          </span>
        </div>
        <label className="space-select">
          <span className="field-label">{t('space.label')}</span>
          <select value={space} onChange={(e) => setSpace(e.target.value)}>
            <option value="local">{t('space.local')}</option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                ☁ {w.name}
              </option>
            ))}
          </select>
        </label>
        <nav>
          {NAV.map((n) => (
            <button key={n} className={`nav-item ${view === n ? 'active' : ''}`} onClick={() => go(n)}>
              <span className="nav-label">
                <Icon name={n} />
                {t(`nav.${n}`)}
              </span>
              {n === 'profiles' && runningCount > 0 && <span className="pill">{runningCount}</span>}
              {n === 'team' && cloud?.connected && <span className="dot-online" title={cloud.email} />}
            </button>
          ))}
        </nav>
        {view === 'profiles' && (
          <div className="folders">
            <div className="folders-head">
              <span>{t('folders.title')}</span>
              {canManageFolders && (
                <button className="icon-btn" onClick={newFolder} title={t('folders.new')} aria-label={t('folders.new')}>
                  +
                </button>
              )}
            </div>
            <FolderItem active={folderFilter === ''} onClick={() => setFolderFilter('')} label={t('folders.all')} count={counts.all} />
            {folders.map((f) => (
              <FolderItem
                key={f.id}
                active={folderFilter === f.id}
                onClick={() => setFolderFilter(f.id)}
                onDoubleClick={() => folderMenu(f)}
                label={f.name}
                count={counts[f.id] || 0}
              />
            ))}
            <FolderItem active={folderFilter === 'none'} onClick={() => setFolderFilter('none')} label={t('folders.none')} count={counts.none} />
          </div>
        )}
      </aside>
      <main className="content">
        {agentDown && <div className="banner-error">{t('agent.down')}</div>}
        {browser?.status === 'installing' && <div className="banner-info">{t('browser.installing')}</div>}
        {browser?.status === 'error' && <div className="banner-error">{t('browser.error', { error: browser.error || '' })}</div>}
        {diag && !diag.ok && (
          <div className="banner-error">
            {t('diag.banner', { names: diag.results.filter((r) => !r.ok).map((r) => r.label).join(', ') })}{' '}
            <button className="link" onClick={() => setView('settings')}>
              {t('diag.open')}
            </button>
          </div>
        )}
        {view === 'home' && (
          <Home
            profiles={profiles}
            proxies={proxies}
            cloud={cloud}
            space={space}
            workspace={workspace}
            go={go}
            reload={async () => {
              await reload();
              await pull();
            }}
          />
        )}
        {view === 'profiles' && (
          <Profiles
            intent={intent}
            profiles={profiles}
            folders={folders}
            proxies={proxies}
            extensions={extensions}
            folderFilter={folderFilter}
            space={space}
            workspace={workspace}
            workspaces={workspaces}
            cloud={cloud}
            reload={async () => {
              await reload();
              await pull();
            }}
            pull={pull}
          />
        )}
        {view === 'proxies' && <Proxies proxies={proxies} reload={reload} />}
        {view === 'extensions' && <Extensions extensions={extensions} profiles={profiles} reload={reload} />}
        {view === 'trash' && <Trash reload={reload} space={space} workspace={workspace} />}
        {view === 'activity' && <Activity profiles={profiles} space={space} />}
        {view === 'team' && (
          <Team
            cloud={cloud}
            workspaces={workspaces}
            space={space}
            setSpace={setSpace}
            reloadCloud={reloadCloud}
            folders={space === 'local' ? [] : folders}
            reloadFolders={reloadFolders}
          />
        )}
        {view === 'settings' && <Settings />}
      </main>
    </div>
  );
}

function FolderItem({ active, label, count, onClick, onDoubleClick }) {
  return (
    <button className={`folder ${active ? 'active' : ''}`} onClick={onClick} onDoubleClick={onDoubleClick}>
      <span className="folder-name">{label}</span>
      <span className="count">{count}</span>
    </button>
  );
}
