import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useI18n } from './i18n.js';
import { Modal, Field, useAction, useToast } from './ui.jsx';

const FILTERS = [{ name: 'Copia de MelCamu7', extensions: ['melcamu'] }];
const MIN = 8;

const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

/** Exportar todos los perfiles a un archivo cifrado, para llevarlos a otro equipo. */
export function ExportDialog({ onClose }) {
  const { t } = useI18n();
  const run = useAction();
  const toast = useToast();
  const [info, setInfo] = useState(null);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api.backupInfo().then(setInfo).catch(() => setInfo(null));
  useEffect(() => {
    load();
  }, []);

  const ok = pass.length >= MIN && pass === pass2 && info?.profiles > 0 && !info?.running.length;
  const go = async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const file = await run(() => window.melcamu.savePath(`perfiles-melcamu7-${stamp}.melcamu`, FILTERS));
    if (!file) return;
    setBusy(true);
    const r = await run(() => api.exportBackup(file, pass));
    setBusy(false);
    if (r) {
      toast(t('backup.exported', { n: r.profiles, size: size(r.bytes) }), 'ok');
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
      {info && (
        <div className="backup-summary">
          <strong>{t('backup.summary', { n: info.profiles, size: size(info.bytes) })}</strong>
          {info.running.length > 0 && (
            <div className="notice">
              {t('backup.closeFirst', { names: info.running.join(', ') })}{' '}
              <button className="btn btn-small" onClick={load}>
                {t('backup.recheck')}
              </button>
            </div>
          )}
        </div>
      )}
      <div className="form-grid two">
        <Field label={t('backup.password')} help={t('backup.passwordHelp')}>
          <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" autoFocus />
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
          <strong className="ok-text">{t('backup.imported', { n: result.imported })}</strong>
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
