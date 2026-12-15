import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from './api.js';
import { useI18n } from './i18n.js';
import { Field, useAction, useToast, usePrompt } from './ui.jsx';

const DEFAULT_SERVER = 'http://127.0.0.1:8787';

/** Inicio de sesión, espacios de trabajo, miembros y acceso por carpeta. */
export function Team({ cloud, workspaces, space, setSpace, reloadCloud, folders, reloadFolders }) {
  const { t } = useI18n();
  if (!cloud?.connected) return <Login cloud={cloud} onDone={reloadCloud} />;
  const ws = workspaces.find((w) => w.id === space);
  return (
    <section className="view settings">
      <div className="toolbar">
        <h1>{t('nav.team')}</h1>
      </div>
      <Account cloud={cloud} onLogout={reloadCloud} />
      <TwoFactor cloud={cloud} onChange={reloadCloud} />
      <Workspaces workspaces={workspaces} space={space} setSpace={setSpace} reloadCloud={reloadCloud} />
      {ws && <Members ws={ws} me={cloud.userId} folders={folders} reloadFolders={reloadFolders} needs2fa={!cloud.twoFactorEnabled} />}
    </section>
  );
}

function Login({ cloud, onDone }) {
  const { t } = useI18n();
  const run = useAction();
  const [mode, setMode] = useState('login');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ serverUrl: cloud?.serverUrl || DEFAULT_SERVER, email: '', password: '', totp: '' });
  const [needCode, setNeedCode] = useState(false);
  const toast = useToast();
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === 'login') await api.cloudLogin(form);
      else await api.cloudRegister(form);
      onDone();
    } catch (err) {
      if (err.code === 'TWO_FACTOR_REQUIRED') setNeedCode(true);
      else toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="view settings">
      <div className="toolbar">
        <h1>{t('cloud.title')}</h1>
      </div>
      <form className="card form-grid" onSubmit={submit}>
        <p className="help">{t('cloud.intro')}</p>
        <Field label={t('cloud.server')}>
          <input value={form.serverUrl} onChange={set('serverUrl')} />
        </Field>
        <Field label={t('cloud.email')}>
          <input type="email" value={form.email} onChange={set('email')} autoFocus autoComplete="username" />
        </Field>
        <Field label={t('cloud.password')} help={mode === 'register' ? t('cloud.passwordWarn') : undefined}>
          <input
            type="password"
            value={form.password}
            onChange={set('password')}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
        </Field>
        {needCode && mode === 'login' && (
          <Field label={t('tfa.loginCode')} help={t('tfa.loginHelp')}>
            <input value={form.totp} onChange={set('totp')} autoFocus inputMode="numeric" autoComplete="one-time-code" />
          </Field>
        )}
        <div className="row">
          <button className="btn btn-primary" disabled={busy || !form.email || form.password.length < 10 || (needCode && !form.totp)}>
            {busy ? '…' : mode === 'login' ? t('cloud.login') : t('cloud.register')}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? t('cloud.noAccount') : t('cloud.haveAccount')}
          </button>
        </div>
      </form>
    </section>
  );
}

function Account({ cloud, onLogout }) {
  const { t } = useI18n();
  const run = useAction();
  return (
    <div className="card">
      <div className="kv">
        <span>{t('cloud.connectedAs')}</span>
        <strong>{cloud.email}</strong>
        <span>{t('cloud.server')}</span>
        <code>{cloud.serverUrl}</code>
        <span>{t('cloud.keyFp')}</span>
        <span>
          <code>{cloud.keyFingerprint}</code> <span className="muted small">{t('cloud.keyFpHelp')}</span>
        </span>
        <span>{t('key.protection')}</span>
        <span className={cloud.keyProtection === 'system' ? 'ok-text' : 'warn-text'}>
          {cloud.keyProtection === 'system' ? `✓ ${t('key.system')}` : t('key.file')}
        </span>
      </div>
      <button className="btn btn-small" style={{ marginTop: 12 }} onClick={async () => (await run(() => api.cloudLogout())) && onLogout()}>
        {t('cloud.logout')}
      </button>
    </div>
  );
}

function Workspaces({ workspaces, space, setSpace, reloadCloud }) {
  const { t } = useI18n();
  const run = useAction();
  const ask = usePrompt();
  const create = async () => {
    const name = await ask(t('cloud.wsNamePrompt'));
    if (!name?.trim()) return;
    const ws = await run(() => api.createWorkspace(name));
    if (ws) {
      await reloadCloud();
      setSpace(ws.id);
    }
  };
  return (
    <div className="card">
      <div className="row space-between">
        <h3>{t('cloud.workspaces')}</h3>
        <button className="btn btn-small" onClick={create}>
          + {t('cloud.newWorkspace')}
        </button>
      </div>
      {workspaces.length === 0 ? (
        <p className="help">{t('cloud.noWorkspaces')}</p>
      ) : (
        <div className="ws-list">
          {workspaces.map((w) => (
            <button key={w.id} className={`ws-item ${space === w.id ? 'active' : ''}`} onClick={() => setSpace(w.id)}>
              <span>{w.name}</span>
              <span className="muted small">{t(`cloud.role.${w.role}`)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Members({ ws, me, folders, reloadFolders, needs2fa }) {
  const { t } = useI18n();
  const run = useAction();
  const toast = useToast();
  const [members, setMembers] = useState([]);
  const [email, setEmail] = useState('');
  const owner = ws.role === 'owner';
  const load = async () => setMembers((await run(() => api.members(ws.id))) || []);
  useEffect(() => {
    load();
  }, [ws.id]);

  const add = async (e) => {
    e.preventDefault();
    const r = await run(() => api.addMember(ws.id, email.trim(), 'member'));
    if (r) {
      toast(t('cloud.added', { fp: r.keyFingerprint }), 'ok');
      setEmail('');
      load();
    }
  };
  const remove = async (m) => {
    if (!confirm(t('cloud.removeConfirm', { email: m.email }))) return;
    const r = await run(() => api.removeMember(ws.id, m.id));
    if (r) {
      toast(t('cloud.removed', { v: r.keyVersion }), 'ok');
      load();
      reloadFolders();
    }
  };
  const toggleAccess = async (folder, userId) => {
    const ids = new Set(folder.memberIds || []);
    ids.has(userId) ? ids.delete(userId) : ids.add(userId);
    if (await run(() => api.setFolderAccess(ws.id, folder.id, [...ids]))) reloadFolders();
  };
  const plainMembers = members.filter((m) => m.role === 'member');

  return (
    <>
      <div className="card">
        <h3>
          {t('cloud.members')} · {ws.name}
        </h3>
        {owner && needs2fa && <div className="notice">{t('tfa.ownerBanner')}</div>}
        <table className="table compact">
          <tbody>
            {members.map((m) => (
              <tr key={m.id}>
                <td>
                  {m.email} {m.id === me && <span className="muted small">({t('cloud.you')})</span>}
                </td>
                <td style={{ width: 150 }}>
                  {owner && m.id !== me ? (
                    <select
                      value={m.role}
                      onChange={async (e) => (await run(() => api.setRole(ws.id, m.id, e.target.value))) && load()}
                    >
                      <option value="owner">{t('cloud.role.owner')}</option>
                      <option value="member">{t('cloud.role.member')}</option>
                    </select>
                  ) : (
                    t(`cloud.role.${m.role}`)
                  )}
                </td>
                <td className="col-actions">
                  {owner && m.id !== me && (
                    <button className="btn btn-small btn-ghost danger" onClick={() => remove(m)}>
                      {t('cloud.remove')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {owner ? (
          <form className="row" style={{ marginTop: 12 }} onSubmit={add}>
            <input type="email" placeholder="persona@empresa.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn btn-primary" disabled={!email.includes('@')}>
              {t('cloud.addMember')}
            </button>
          </form>
        ) : (
          <p className="help">{t('cloud.onlyOwner')}</p>
        )}
        {owner && <p className="field-help">{t('cloud.addHelp')}</p>}
      </div>

      {owner && plainMembers.length > 0 && folders.length > 0 && (
        <div className="card">
          <h3>{t('cloud.folderAccess')}</h3>
          <p className="help">{t('cloud.folderAccessHelp')}</p>
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('col.folder')}</th>
                {plainMembers.map((m) => (
                  <th key={m.id}>{m.email}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {folders.map((f) => (
                <tr key={f.id}>
                  <td>{f.name}</td>
                  {plainMembers.map((m) => (
                    <td key={m.id}>
                      <input
                        type="checkbox"
                        checked={(f.memberIds || []).includes(m.id)}
                        onChange={() => toggleAccess(f, m.id)}
                        aria-label={`${f.name} · ${m.email}`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function TwoFactor({ cloud, onChange }) {
  const { t } = useI18n();
  const run = useAction();
  const [setup, setSetup] = useState(null); // { secret, qr }
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(null);

  const start = async () => {
    const r = await run(() => api.twoFactorSetup());
    if (r) setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.uri, { margin: 1, width: 200 }) });
  };
  const enable = async (e) => {
    e.preventDefault();
    const r = await run(() => api.twoFactorEnable(code));
    if (r) {
      setSetup(null);
      setCode('');
      setRecovery(r.recoveryCodes);
      onChange();
    }
  };
  const disable = async (e) => {
    e.preventDefault();
    if (await run(() => api.twoFactorDisable(code))) {
      setCode('');
      onChange();
    }
  };

  if (recovery) {
    return (
      <div className="card">
        <h3>{t('tfa.recoveryTitle')}</h3>
        <p className="help">{t('tfa.recoveryHelp')}</p>
        <div className="recovery-grid mono">
          {recovery.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button
            className="btn"
            onClick={() =>
              run(() => window.melcamu.saveFile('melcamu7-codigos-recuperacion.txt', `MelCamu7 · ${cloud.email}\n\n${recovery.join('\n')}\n`))
            }
          >
            {t('tfa.saveFile')}
          </button>
          <button className="btn btn-primary" onClick={() => setRecovery(null)}>
            {t('tfa.saved')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <h3>{t('tfa.title')}</h3>
      <p className={cloud.twoFactorEnabled ? 'help ok-text' : 'help warn-text'}>{cloud.twoFactorEnabled ? `✓ ${t('tfa.on')}` : t('tfa.off')}</p>
      {!cloud.twoFactorEnabled && !setup && (
        <button className="btn btn-primary" onClick={start}>
          {t('tfa.enable')}
        </button>
      )}
      {setup && (
        <form className="tfa-setup" onSubmit={enable}>
          <img src={setup.qr} alt="QR" width="200" height="200" />
          <div className="form-grid">
            <p className="help">{t('tfa.scan')}</p>
            <Field label={t('tfa.secret')}>
              <code className="secret">{setup.secret.match(/.{1,4}/g).join(' ')}</code>
            </Field>
            <Field label={t('tfa.code')}>
              <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus />
            </Field>
            <button className="btn btn-primary" disabled={code.replace(/\s/g, '').length !== 6}>
              {t('tfa.confirm')}
            </button>
          </div>
        </form>
      )}
      {cloud.twoFactorEnabled && (
        <form className="row" onSubmit={disable}>
          <input placeholder={t('tfa.codeOrRecovery')} value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn btn-ghost danger" disabled={!code.trim()}>
            {t('tfa.disable')}
          </button>
        </form>
      )}
    </div>
  );
}
