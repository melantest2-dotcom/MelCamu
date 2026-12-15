import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useI18n } from './i18n.js';
import { Modal, Field, useAction, useToast } from './ui.jsx';
import { ProfileMark } from './icons.jsx';

const FILTERS = [{ name: 'Copia de MelCamu7', extensions: ['melcamu'] }];
const MIN = 8;

const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

/**
 * Exportar perfiles a un archivo cifrado, para llevarlos a otro equipo. Se eligen cuáles (todos
 * marcados por defecto, o solo `initialIds` si se abre desde un perfil).
 */
export function ExportDialog({ onClose, initialIds = null }) {
  const { t } = useI18n();
  const run = useAction();
  const toast = useToast();
  const [info, setInfo] = useState(null);
  const [chosen, setChosen] = useState(new Set());
  const [q, setQ] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState(false);
  const load = (first) =>
    api
      .backupInfo()
      .then((r) => {
        setInfo(r);
        if (first) setChosen(new Set(initialIds || r.profiles.map((p) => p.id)));
      })
      .catch(() => setInfo(null));
  useEffect(() => {
    load(true);
  }, []);

  const list = info?.profiles || [];
  const needle = q.trim().toLowerCase();
  const visible = list.filter((p) => !needle || `${p.name} ${p.tags.join(' ')}`.toLowerCase().includes(needle));
  const allOn = visible.length > 0 && visible.every((p) => chosen.has(p.id));
  const selected = list.filter((p) => chosen.has(p.id));
  const running = selected.filter((p) => p.running);
  const bytes = selected.reduce((a, p) => a + p.bytes, 0);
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

  const ok = pass.length >= MIN && pass === pass2 && selected.length > 0 && !running.length;
  const go = async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const base = selected.length === 1 ? selected[0].name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'perfil' : 'perfiles-melcamu7';
    const file = await run(() => window.melcamu.savePath(`${base}-${stamp}.melcamu`, FILTERS));
    if (!file) return;
    setBusy(true);
    const r = await run(() => api.exportBackup(file, pass, selected.map((p) => p.id)));
    setBusy(false);
    if (r) {
      toast(t(r.profiles === 1 ? 'backup.exportedOne' : 'backup.exported', { n: r.profiles, size: size(r.bytes) }), 'ok');
      onClose();
    }
  };

  return (
    <Modal
      title={t('backup.exportTitle')}
      onClose={busy ? () => {} : onClose}
      wide
      footer={
        <>
          <span className="muted small footer-note">{t(selected.length === 1 ? 'backup.summaryOne' : 'backup.summary', { n: selected.length, size: size(bytes) })}</span>
          <button className="btn" onClick={onClose} disabled={busy}>
            {t('action.cancel')}
          </button>
          <button className="btn btn-primary" disabled={!ok || busy} onClick={go}>
            {busy ? t('backup.working') : t('backup.exportBtn')}
          </button>
        </>
      }
    >
      <p className="help">{t('backup.exportHelp')}</p>
      <Field label={t('backup.which')}>
        <div className="row">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('profiles.search')} aria-label={t('profiles.search')} />
          <button className="btn" onClick={toggleAll} disabled={!visible.length}>
            {allOn ? t('ext.noneVisible') : t('ext.allVisible')}
          </button>
        </div>
      </Field>
      {info && list.length === 0 ? (
        <p className="help">{t('backup.none')}</p>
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
              <span className="muted small spacer-left">{size(p.bytes)}</span>
              {p.running && <span className="warn-text small">· {t('backup.isOpen')}</span>}
            </label>
          ))}
        </div>
      )}
      {running.length > 0 && (
        <div className="notice backup-notice">
          {t('backup.closeFirst', { names: running.map((p) => p.name).join(', ') })}{' '}
          <button className="btn btn-small" onClick={() => load(false)}>
            {t('backup.recheck')}
          </button>
        </div>
      )}
      <div className="form-grid two">
        <Field label={t('backup.password')} help={t('backup.passwordHelp')}>
          <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label={t('backup.password2')} help={pass2 && pass !== pass2 ? t('backup.mismatch') : null}>
          <input type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} autoComplete="new-password" />
        </Field>
      </div>
      <p className="warn-text small">{t('backup.warn')}</p>
      {busy && <p className="muted small">{t('backup.wait')}</p>}
    </Modal>
  );
}

/** Importar una copia hecha en otro equipo. */
export function ImportDialog({ onClose, onDone }) {
  const { t, lang } = useI18n();
  const run = useAction();
  const [file, setFile] = useState(null);
  const [head, setHead] = useState(null);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const pick = async () => {
    const f = await run(() => window.melcamu.openPath(FILTERS));
    if (!f) return;
    const h = await run(() => api.backupHeader(f));
    if (h) {
      setFile(f);
      setHead(h);
    }
  };
  const go = async () => {
    setBusy(true);
    const r = await run(() => api.importBackup(file, pass));
    setBusy(false);
    if (r) {
      setResult(r);
      onDone?.();
    }
  };

  return (
    <Modal
      title={t('backup.importTitle')}
      onClose={busy ? () => {} : onClose}
      wide
      footer={
        result ? (
          <button className="btn btn-primary" onClick={onClose}>
            {t('backup.close')}
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose} disabled={busy}>
              {t('action.cancel')}
            </button>
            <button className="btn btn-primary" disabled={!file || pass.length < MIN || busy} onClick={go}>
              {busy ? t('backup.working') : t('backup.importBtn')}
            </button>
          </>
        )
      }
    >
      {result ? (
        <div className="backup-summary">
          <strong className={result.imported ? 'ok-text' : 'warn-text'}>{result.imported ? t('backup.imported', { n: result.imported }) : t('backup.importedNone')}</strong>
          {result.restored?.length > 0 && <p className="small">{t('backup.restored', { names: result.restored.join(', ') })}</p>}
          <p className="small">{t('backup.importedExtra', { proxies: result.proxies, extensions: result.extensions, folders: result.folders })}</p>
          {result.skipped.length > 0 && <p className="muted small">{t('backup.skipped', { names: result.skipped.join(', ') })}</p>}
          <p className="small">{t('backup.afterImport')}</p>
        </div>
      ) : (
        <>
          <p className="help">{t('backup.importHelp')}</p>
          <div className="row">
            <button className="btn" onClick={pick} disabled={busy}>
              {t('backup.pick')}
            </button>
            {file && <span className="mono small">{file}</span>}
          </div>
          {head && (
            <p className="small">
              {t('backup.fileInfo', { n: head.profiles ?? '?', date: head.createdAt ? new Date(head.createdAt).toLocaleString(lang) : '?' })}
            </p>
          )}
          <Field label={t('backup.password')}>
            <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="off" onKeyDown={(e) => e.key === 'Enter' && file && pass.length >= MIN && !busy && go()} />
          </Field>
          {busy && <p className="muted small">{t('backup.wait')}</p>}
        </>
      )}
    </Modal>
  );
}
