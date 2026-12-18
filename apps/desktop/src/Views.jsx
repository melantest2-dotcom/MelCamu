import { useEffect, useState } from 'react';
import { ProfileMark } from './icons.jsx';
import { api, agent } from './api.js';
import { useI18n } from './i18n.js';
import { Modal, Field, useAction, useToast, formatDate, osLabel, copy } from './ui.jsx';

// ---------- proxies ----------

export function Proxies({ proxies, reload }) {
  const { t } = useI18n();
  const run = useAction();
  const toast = useToast();
  const [importOpen, setImportOpen] = useState(false);
  const [form, setForm] = useState(null); // null | 'new' | proxy a editar
  const [checking, setChecking] = useState(new Set());
  const rotate = async (p) => {
    setChecking((s) => new Set([...s, p.id]));
    const r = await run(() => api.rotateProxy(p.id));
    setChecking(new Set());
    if (r) toast(r.ok ? t('proxies.rotated', { ip: r.ip }) : t('proxies.rotatedFail'), r.ok ? 'ok' : 'error');
    reload();
  };

  const check = async (ids) => {
    setChecking((s) => new Set([...s, ...ids]));
    for (let i = 0; i < ids.length; i += 5) {
      await Promise.all(ids.slice(i, i + 5).map((id) => run(() => api.checkProxy(id))));
    }
    setChecking(new Set());
    reload();
  };

  return (
    <section className="view">
      <div className="toolbar">
        <h1>{t('proxies.title')}</h1>
        <div className="spacer" />
        <button className="btn" disabled={!proxies.length || checking.size > 0} onClick={() => check(proxies.map((p) => p.id))}>
          {t('action.checkAll')}
        </button>
        <button className="btn" onClick={() => setImportOpen(true)}>
          {t('proxies.import')}
        </button>
        <button className="btn btn-primary" onClick={() => setForm('new')}>
          + {t('proxies.add')}
        </button>
      </div>
      {proxies.length === 0 ? (
        <div className="empty">{t('proxies.empty')}</div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('proxies.address')}</th>
                <th>{t('proxies.type')}</th>
                <th>{t('proxies.label')}</th>
                <th>{t('col.status')}</th>
                <th>{t('proxies.exitIp')}</th>
                <th>{t('proxies.country')}</th>
                <th>{t('proxies.latency')}</th>
                <th>{t('proxies.profiles')}</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {proxies.map((p) => (
                <tr key={p.id}>
                  <td className="mono small">
                    {p.username ? `${p.username}@` : ''}
                    {p.host}:{p.port}
                  </td>
                  <td>{p.type.toUpperCase()}</td>
                  <td>
                    <input
                      className="inline-input"
                      defaultValue={p.label}
                      onBlur={(e) => e.target.value !== p.label && run(() => api.updateProxy(p.id, { label: e.target.value }))}
                    />
                  </td>
                  <td>
                    {checking.has(p.id) ? (
                      <span className="badge badge-starting">…</span>
                    ) : !p.status ? (
                      <span className="badge">{t('proxies.unchecked')}</span>
                    ) : p.status.ok ? (
                      <span className="badge badge-running">{t('proxies.ok')}</span>
                    ) : (
                      <span className="badge badge-error" title={p.status.error}>
                        {t('proxies.fail')}
                      </span>
                    )}
                  </td>
                  <td className="mono small">{p.status?.ip || ''}</td>
                  <td>{p.status?.country || ''}</td>
                  <td className="small">{p.status?.latencyMs ? `${p.status.latencyMs} ms` : ''}</td>
                  <td>{p.profileCount}</td>
                  <td className="col-actions">
                    {p.rotateUrl && (
                      <button className="btn btn-small" disabled={checking.has(p.id)} onClick={() => rotate(p)} title={t('proxies.rotateHelp')}>
                        ↻ {t('proxies.rotate')}
                      </button>
                    )}
                    <button className="btn btn-small" disabled={checking.has(p.id)} onClick={() => check([p.id])}>
                      {t('action.check')}
                    </button>
                    <button className="btn btn-small" onClick={() => setForm(p)}>
                      {t('action.edit')}
                    </button>
                    <button
                      className="btn btn-small btn-ghost danger"
                      onClick={async () => {
                        if (!confirm(t('proxies.deleteConfirm'))) return;
                        if (await run(() => api.deleteProxy(p.id))) reload();
                      }}
                    >
                      {t('action.delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {form && (
        <ProxyForm
          proxy={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onDone={() => {
            setForm(null);
            reload();
          }}
        />
      )}
      {importOpen && (
        <ImportProxies
          onClose={() => setImportOpen(false)}
          onDone={(r) => {
            setImportOpen(false);
            toast(`${r.created.length} proxies`, 'ok');
            if (r.errors.length) toast(t('bulk.proxyErrors', { n: r.errors.length }), 'error');
            reload();
          }}
        />
      )}
    </section>
  );
}

/** Alta o edición de un proxy con todas sus opciones. */
function ProxyForm({ proxy, onClose, onDone }) {
  const { t } = useI18n();
  const run = useAction();
  const [f, setF] = useState({
    label: proxy?.label || '',
    type: proxy?.type || 'http',
    host: proxy?.host || '',
    port: proxy?.port ? String(proxy.port) : '',
    username: proxy?.username || '',
    password: '',
    rotateUrl: proxy?.rotateUrl || '',
  });
  const [paste, setPaste] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [test, setTest] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  /** Pegar una línea completa (host:puerto:usuario:clave, tipo://usuario:clave@host:puerto…) rellena los campos. */
  const fromLine = (line) => {
    setPaste(line);
    let text = line.trim();
    if (!text) return;
    const next = {};
    const scheme = text.match(/^([a-z0-9]+):\/\//i);
    if (scheme) {
      const ty = scheme[1].toLowerCase();
      next.type = ty === 'socks' || ty === 'socks5h' ? 'socks5' : ty;
      text = text.slice(scheme[0].length);
    }
    const at = text.lastIndexOf('@');
    if (at !== -1) {
      const [user, ...pw] = text.slice(0, at).split(':');
      const hp = text.slice(at + 1);
      Object.assign(next, { username: decodeURIComponent(user), password: decodeURIComponent(pw.join(':')), host: hp.slice(0, hp.lastIndexOf(':')), port: hp.slice(hp.lastIndexOf(':') + 1) });
    } else {
      const parts = text.split(':');
      if (parts.length >= 2) Object.assign(next, { host: parts[0], port: parts[1] });
      if (parts.length >= 4) Object.assign(next, { username: parts[2], password: parts.slice(3).join(':') });
    }
    setF((x) => ({ ...x, ...next }));
  };

  const line = () => `${f.type}://${f.username ? `${encodeURIComponent(f.username)}:${encodeURIComponent(f.password)}@` : ''}${f.host}:${f.port}`;
  const canTest = f.host && f.port && (!proxy || !f.username || f.password);
  const valid = f.host.trim() && /^\d+$/.test(f.port) && Number(f.port) <= 65535;

  const save = async () => {
    setBusy(true);
    const body = { ...f, port: Number(f.port) };
    const r = await run(() => (proxy ? api.updateProxy(proxy.id, body) : api.createProxy(body)));
    setBusy(false);
    if (r) onDone(r);
  };

  return (
    <Modal
      title={proxy ? `${t('proxies.edit')} · ${proxy.label || proxy.host}` : t('proxies.add')}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button className="btn btn-primary" disabled={!valid || busy} onClick={save}>
            {busy ? '…' : proxy ? t('action.save') : t('proxies.add')}
          </button>
        </>
      }
    >
      {!proxy && (
        <Field label={t('proxies.paste')} help={t('proxies.importHelp')}>
          <input className="mono" value={paste} onChange={(e) => fromLine(e.target.value)} placeholder="host:puerto:usuario:clave" autoFocus />
        </Field>
      )}
      <div className="form-grid two">
        <Field label={t('proxies.label')}>
          <input value={f.label} onChange={set('label')} placeholder={t('proxies.labelPh')} />
        </Field>
        <Field label={t('proxies.type')}>
          <select value={f.type} onChange={set('type')}>
            <option value="http">HTTP</option>
            <option value="https">HTTPS</option>
            <option value="socks5">SOCKS5</option>
          </select>
        </Field>
        <Field label={t('proxies.host')}>
          <input className="mono" value={f.host} onChange={set('host')} placeholder="203.0.113.10" />
        </Field>
        <Field label={t('proxies.port')}>
          <input className="mono" value={f.port} onChange={set('port')} placeholder="8080" inputMode="numeric" />
        </Field>
        <Field label={t('proxies.user')}>
          <input className="mono" value={f.username} onChange={set('username')} autoComplete="off" />
        </Field>
        <Field label={t('proxies.pass')} help={proxy?.hasPassword ? t('proxies.passKeep') : null}>
          <div className="row">
            <input className="mono" type={showPass ? 'text' : 'password'} value={f.password} onChange={set('password')} autoComplete="new-password" />
            <button type="button" className="btn btn-small" onClick={() => setShowPass((v) => !v)}>
              {showPass ? t('proxies.hide') : t('proxies.show')}
            </button>
          </div>
        </Field>
      </div>
      <Field label={t('proxies.rotateUrl')} help={t('proxies.rotateUrlHelp')}>
        <input className="mono" value={f.rotateUrl} onChange={set('rotateUrl')} placeholder="https://proveedor.com/api/changeip?key=…" />
      </Field>
      <div className="row">
        <button
          type="button"
          className="btn"
          disabled={!canTest || test?.loading}
          onClick={async () => {
            setTest({ loading: true });
            setTest((await run(() => api.testProxy(line(), f.type))) || null);
          }}
        >
          {test?.loading ? '…' : t('proxies.test')}
        </button>
        {test && !test.loading && (
          <span className={test.ok ? 'ok-text' : 'warn-text'}>
            {test.ok ? `✓ ${test.ip}${test.country ? ` · ${test.country}` : ''}${test.timezone ? ` · ${test.timezone}` : ''} · ${test.latencyMs} ms` : `✗ ${test.error}`}
          </span>
        )}
        {proxy && f.username && !f.password && <span className="muted small">{t('proxies.testNeedsPass')}</span>}
      </div>
    </Modal>
  );
}

function ImportProxies({ onClose, onDone }) {
  const { t } = useI18n();
  const run = useAction();
  const [text, setText] = useState('');
  const [type, setType] = useState('http');
  const fromFile = async () => {
    const f = await run(() => window.melcamu.openFile([{ name: 'Texto', extensions: ['txt', 'csv'] }]));
    if (f) setText(f.content);
  };
  return (
    <Modal
      title={t('proxies.import')}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            className="btn btn-primary"
            disabled={!text.trim()}
            onClick={async () => {
              const r = await run(() => api.importProxies(text, type));
              if (r) onDone(r);
            }}
          >
            {t('action.import')}
          </button>
        </>
      }
    >
      <Field label={t('bulk.proxyType')}>
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="http">HTTP</option>
          <option value="https">HTTPS</option>
          <option value="socks5">SOCKS5</option>
        </select>
      </Field>
      <Field label={t('proxies.title')} help={t('proxies.importHelp')}>
        <textarea rows={10} className="mono" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      </Field>
      <button className="btn btn-small" onClick={fromFile}>
        {t('action.fromFile')}
      </button>
    </Modal>
  );
}

// ---------- papelera ----------

export function Trash({ reload, space = 'local', workspace }) {
  const { t, lang } = useI18n();
  const run = useAction();
  const [items, setItems] = useState([]);
  const cloud = space !== 'local';
  const load = async () =>
    setItems((await run(() => (cloud ? api.cloudTrash(space) : api.profiles({ trash: 1, workspace: 'local' })))) || []);
  useEffect(() => {
    load();
  }, [space]);
  const after = () => {
    load();
    reload();
  };
  return (
    <section className="view">
      <div className="toolbar">
        <h1>{t('nav.trash')}</h1>
      </div>
      <p className="help">{cloud ? t('cloud.trashHelp') : t('trash.help')}</p>
      {items.length === 0 ? (
        <div className="empty">{t('trash.empty')}</div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('col.name')}</th>
                <th>{t('col.os')}</th>
                <th>{t('trash.deletedAt')}</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <ProfileMark profile={p} />
                    {p.name}
                  </td>
                  <td>{p.os ? osLabel(p.os) : '☁'}</td>
                  <td className="muted small">{formatDate(p.deletedAt, lang)}</td>
                  <td className="col-actions">
                    <button
                      className="btn btn-small"
                      onClick={async () => (await run(() => (cloud ? api.cloudRestore(space, p.id) : api.restoreProfile(p.id)))) && after()}
                    >
                      {t('action.restore')}
                    </button>
                    {(!cloud || workspace?.role === 'owner') && (
                      <button
                        className="btn btn-small btn-ghost danger"
                        onClick={async () => {
                          if (!confirm(t('trash.purgeConfirm', { name: p.name }))) return;
                          if (await run(() => (cloud ? api.cloudPurge(space, p.id) : api.purgeProfile(p.id)))) after();
                        }}
                      >
                        {t('action.purge')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---------- historial ----------

const ACTIONS = {
  es: {
    'profile.create': 'Creó el perfil',
    'profile.bulkCreate': 'Creación masiva',
    'profile.update': 'Editó el perfil',
    'profile.start': 'Abrió el perfil',
    'profile.stop': 'Cerró el perfil',
    'profile.trash': 'Envió a la papelera',
    'profile.restore': 'Restauró el perfil',
    'profile.purge': 'Borró para siempre',
    'profile.fingerprint': 'Generó una huella nueva',
    'profile.cookies.export': 'Exportó cookies',
    'profile.cookies.import': 'Importó cookies',
    'profile.open': 'Abrió el perfil',
    'profile.sync': 'Subió los datos del perfil',
    'profile.sync.error': 'Error al subir datos',
    'profile.uploadToCloud': 'Subió el perfil a la nube',
    'profile.forceUnlock': 'Liberó un bloqueo',
    'member.add': 'Agregó un miembro',
    'member.remove': 'Quitó un miembro',
    'member.role': 'Cambió un rol',
    'folder.access': 'Cambió el acceso a una carpeta',
    'workspace.create': 'Creó el espacio',
    'workspace.rotateKey': 'Cambió la clave del espacio',
  },
  en: {
    'profile.create': 'Created profile',
    'profile.bulkCreate': 'Bulk create',
    'profile.update': 'Edited profile',
    'profile.start': 'Opened profile',
    'profile.stop': 'Closed profile',
    'profile.trash': 'Moved to trash',
    'profile.restore': 'Restored profile',
    'profile.purge': 'Deleted forever',
    'profile.fingerprint': 'New fingerprint',
    'profile.cookies.export': 'Exported cookies',
    'profile.cookies.import': 'Imported cookies',
    'profile.open': 'Opened profile',
    'profile.sync': 'Uploaded profile data',
    'profile.sync.error': 'Upload error',
    'profile.uploadToCloud': 'Uploaded profile to cloud',
    'profile.forceUnlock': 'Released a lock',
    'member.add': 'Added a member',
    'member.remove': 'Removed a member',
    'member.role': 'Changed a role',
    'folder.access': 'Changed folder access',
    'workspace.create': 'Created workspace',
    'workspace.rotateKey': 'Rotated workspace key',
  },
};

export function Activity({ profiles, space = 'local' }) {
  const { t, lang } = useI18n();
  const run = useAction();
  const [items, setItems] = useState([]);
  const cloud = space !== 'local';
  useEffect(() => {
    run(() => (cloud ? api.cloudActivity(space) : api.activity({ limit: 500 }))).then((r) => r && setItems(r));
  }, [space]);
  const name = (id) => profiles.find((p) => p.id === id)?.name || (id ? id.slice(0, 8) : '');
  return (
    <section className="view">
      <div className="toolbar">
        <h1>{t('nav.activity')}</h1>
      </div>
      {items.length === 0 ? (
        <div className="empty">{t('activity.empty')}</div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('activity.when')}</th>
                <th>{t('activity.what')}</th>
                <th>{t('activity.profile')}</th>
                {cloud && <th>{t('cloud.email')}</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <td className="muted small">{formatDate(a.at, lang)}</td>
                  <td>
                    {ACTIONS[lang]?.[a.action] || a.action}
                    {a.details?.count !== undefined && <span className="muted"> · {a.details.count}</span>}
                  </td>
                  <td>{name(a.profileId)}</td>
                  {cloud && <td className="muted small">{a.email}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---------- configuración ----------

/** Diagnóstico de conexión: comprueba cada pieza que necesita la app y muestra cuál falla y por qué. */
function Diagnostics() {
  const { t } = useI18n();
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setReport(await api.diagnostics());
    } catch (e) {
      setReport({ ok: false, results: [{ id: 'agent', label: t('diag.agent'), ok: false, detail: e.message }] });
    }
    setBusy(false);
  };
  return (
    <div className="card">
      <h3>{t('diag.title')}</h3>
      <p className="help">{t('diag.help')}</p>
      <div className="row">
        <button className="btn btn-primary" onClick={run} disabled={busy}>
          {busy ? t('diag.running') : t('diag.run')}
        </button>
        {report && <span className={report.ok ? 'ok-text' : 'warn-text'}>{report.ok ? t('diag.allOk') : t('diag.someFail')}</span>}
      </div>
      {report && (
        <ul className="diag-list">
          {report.results.map((r) => (
            <li key={r.id} className={r.ok ? 'ok' : 'fail'}>
              <span className="diag-mark">{r.ok ? '✓' : '✗'}</span>
              <span>
                <strong>{r.label}</strong>
                <span className="muted small"> · {r.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Settings() {
  const { t, lang, setLang } = useI18n();
  const toast = useToast();
  const [show, setShow] = useState(false);
  const info = agent();
  const base = `http://127.0.0.1:${info.port}`;
  const example = `import { firefox } from 'playwright-core';

const API = '${base}';
const headers = { 'x-api-key': process.env.MELCAMU_API_KEY };

// 1. Abre el perfil (o lo reutiliza si ya está abierto)
const { wsEndpoint } = await fetch(\`\${API}/profiles/PROFILE_ID/start\`, {
  method: 'POST', headers,
}).then((r) => r.json());

// 2. Conéctate a la MISMA ventana del perfil
const browser = await firefox.connect(wsEndpoint);
const context = browser.contexts()[0];
const page = context.pages()[0] ?? (await context.newPage());
await page.goto('https://example.com');

// 3. Desconecta tu script; el perfil sigue abierto
await browser.close();`;
  return (
    <section className="view settings">
      <div className="toolbar">
        <h1>{t('nav.settings')}</h1>
      </div>
      <Diagnostics />
      <div className="card">
        <h3>{t('settings.language')}</h3>
        <select value={lang} onChange={(e) => setLang(e.target.value)}>
          <option value="es">Español</option>
          <option value="en">English</option>
        </select>
      </div>
      <div className="card">
        <h3>{t('settings.api')}</h3>
        <p className="help">{t('settings.apiHelp')}</p>
        <div className="kv">
          <span>{t('settings.port')}</span>
          <code>{base}</code>
          <span>{t('settings.key')}</span>
          <span className="row">
            <code>{show ? info.apiKey : '•'.repeat(24)}</code>
            <button className="btn btn-small" onClick={() => setShow((s) => !s)}>
              {show ? t('settings.hide') : t('settings.show')}
            </button>
            <button
              className="btn btn-small"
              onClick={async () => {
                await copy(info.apiKey);
                toast(t('common.copied'), 'ok');
              }}
            >
              ⧉
            </button>
          </span>
        </div>
        <h4>{t('settings.example')}</h4>
        <pre className="code">{example}</pre>
      </div>
    </section>
  );
}

// ---------- extensiones ----------

export function Extensions({ extensions, profiles = [], reload }) {
  const { t } = useI18n();
  const run = useAction();
  const toast = useToast();
  const [busy, setBusy] = useState(null); // qué se está instalando
  const [assigning, setAssigning] = useState(null); // extensión a la que se eligen perfiles
  const [url, setUrl] = useState('');
  const [catalog, setCatalog] = useState([]);
  const loadCatalog = () => api.extensionCatalog().then(setCatalog).catch(() => setCatalog([]));
  useEffect(() => {
    reload(); // por si se instaló algo fuera de esta pantalla
  }, []);
  useEffect(() => {
    loadCatalog();
  }, [extensions.length]);

  const done = (r) => {
    if (!r) return;
    toast(t(r.updated ? 'ext.updated' : 'ext.installed', { name: r.name }), 'ok');
    reload();
    loadCatalog();
  };
  const installFile = async () => {
    const file = await run(() => window.melcamu.openBinaryFile([{ name: 'Firefox add-on', extensions: ['xpi', 'zip'] }]));
    if (!file) return;
    setBusy('file');
    done(await run(() => api.installExtension(file.name, file.base64)));
    setBusy(null);
  };
  const installUrl = async (value) => {
    setBusy(value);
    const r = await run(() => api.installExtensionFromUrl(value));
    setBusy(null);
    if (r) setUrl('');
    done(r);
  };

  const groups = ['blockers', 'ads', 'tools'];
  return (
    <section className="view">
      <div className="toolbar">
        <h1>{t('nav.extensions')}</h1>
        <div className="spacer" />
        <button className="btn" onClick={installFile} disabled={Boolean(busy)}>
          {t('ext.install')}
        </button>
      </div>
      <p className="help">{t('ext.help')}</p>

      <div className="glass panel">
        <div className="panel-head">
          <h2>{t('ext.byUrl')}</h2>
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) installUrl(url.trim());
          }}
        >
          <input className="mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://addons.mozilla.org/firefox/addon/…" aria-label={t('ext.byUrl')} />
          <button className="btn btn-primary" disabled={!url.trim() || Boolean(busy)}>
            {busy === url.trim() ? '…' : t('ext.add')}
          </button>
        </form>
        <p className="muted small">{t('ext.byUrlHelp')}</p>
      </div>

      <h2>{t('ext.installedTitle')}</h2>
      {extensions.length === 0 ? (
        <div className="empty">{t('ext.empty')}</div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('ext.name')}</th>
                <th>{t('ext.version')}</th>
                <th>{t('ext.all')}</th>
                <th>{t('ext.assigned')}</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {extensions.map((x) => (
                <tr key={x.id}>
                  <td>
                    {x.name}
                    {x.geckoId && <div className="muted small mono">{x.geckoId}</div>}
                  </td>
                  <td className="small">{x.version}</td>
                  <td>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={x.allProfiles}
                        onChange={async (e) => (await run(() => api.updateExtension(x.id, { allProfiles: e.target.checked }))) && reload()}
                      />
                    </label>
                  </td>
                  <td>
                    {x.allProfiles ? (
                      <span className="muted">{t('ext.everyProfile')}</span>
                    ) : (
                      <button className="btn btn-small" onClick={() => setAssigning(x)}>
                        {t('ext.chooseProfiles', { n: x.profileCount })}
                      </button>
                    )}
                  </td>
                  <td className="col-actions">
                    {x.source?.url && (
                      <button className="btn btn-small" disabled={Boolean(busy)} onClick={() => installUrl(x.source.url)} title={t('ext.updateHelp')}>
                        {busy === x.source.url ? '…' : t('ext.update')}
                      </button>
                    )}
                    <button
                      className="btn btn-small btn-ghost danger"
                      onClick={async () => {
                        if (!confirm(t('ext.deleteConfirm', { name: x.name }))) return;
                        if (await run(() => api.deleteExtension(x.id))) {
                          reload();
                          loadCatalog();
                        }
                      }}
                    >
                      {t('action.delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {assigning && (
        <AssignProfiles
          ext={assigning}
          profiles={profiles}
          onClose={() => setAssigning(null)}
          onDone={(r) => {
            setAssigning(null);
            toast(t('ext.assigned.done', { name: r.name, n: r.profileCount }), 'ok');
            reload();
          }}
        />
      )}

      <h2>{t('ext.catalog')}</h2>
      <p className="help">{t('ext.catalogHelp')}</p>
      {groups.map((g) => (
        <div key={g} className="ext-group">
          <h3>{t(`ext.cat.${g}`)}</h3>
          <div className="ext-grid">
            {catalog
              .filter((c) => c.category === g)
              .map((c) => (
                <div key={c.slug} className="glass ext-card">
                  <div className="ext-card-head">
                    <strong>{c.name}</strong>
                    {c.installed ? (
                      <span className="badge badge-running">{t('ext.isInstalled')}</span>
                    ) : (
                      <button className="btn btn-small btn-primary" disabled={Boolean(busy)} onClick={() => installUrl(c.slug)}>
                        {busy === c.slug ? '…' : t('ext.add')}
                      </button>
                    )}
                  </div>
                  <p className="muted small">{c.desc}</p>
                </div>
              ))}
          </div>
        </div>
      ))}
    </section>
  );
}

/** Elegir en qué perfiles va una extensión. */
function AssignProfiles({ ext, profiles, onClose, onDone }) {
  const { t } = useI18n();
  const run = useAction();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState(() => new Set(profiles.filter((p) => (p.extensionIds || []).includes(ext.id)).map((p) => p.id)));
  const needle = q.trim().toLowerCase();
  const visible = profiles.filter((p) => !needle || `${p.name} ${p.tags.join(' ')}`.toLowerCase().includes(needle));
  const allOn = visible.length > 0 && visible.every((p) => chosen.has(p.id));
  const toggle = (id) =>
    setChosen((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const toggleAll = () =>
    setChosen((s) => {
      const n = new Set(s);
      for (const p of visible) allOn ? n.delete(p.id) : n.add(p.id);
      return n;
    });
  return (
    <Modal
      title={t('ext.assignTitle', { name: ext.name })}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="muted small footer-note">{t('ext.assignNote', { n: chosen.size })}</span>
          <button className="btn" onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const r = await run(() => api.assignExtension(ext.id, [...chosen]));
              setBusy(false);
              if (r) onDone(r);
            }}
          >
            {busy ? '…' : t('action.save')}
          </button>
        </>
      }
    >
      <div className="row">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('profiles.search')} aria-label={t('profiles.search')} autoFocus />
        <button className="btn" onClick={toggleAll} disabled={!visible.length}>
          {allOn ? t('ext.noneVisible') : t('ext.allVisible')}
        </button>
      </div>
      {profiles.length === 0 ? (
        <p className="help">{t('profiles.empty')}</p>
      ) : (
        <div className="check-list assign-list">
          {visible.map((p) => (
            <label key={p.id} className="check">
              <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} />
              <ProfileMark profile={p} size={16} />
              <span>{p.name}</span>
              {p.tags.map((tag) => (
                <span key={tag} className="tag">
                  {tag}
                </span>
              ))}
              {p.status === 'running' && <span className="muted small">· {t('ext.reopen')}</span>}
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}
