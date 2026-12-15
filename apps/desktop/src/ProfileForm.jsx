import { useState } from 'react';
import { api } from './api.js';
import { useI18n } from './i18n.js';
import { Modal, Field, useAction, osLabel } from './ui.jsx';

const OS = ['windows', 'macos', 'linux'];

export function BulkForm({ folders, workspaceId, defaultFolderId, onClose, onDone }) {
  const { t } = useI18n();
  const run = useAction();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    count: 10,
    namePrefix: 'Perfil',
    os: 'windows',
    purpose: 'general',
    folderId: defaultFolderId || '',
    tags: '',
    proxiesText: '',
    proxyType: 'http',
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const fromFile = async () => {
    const file = await run(() => window.melcamu.openFile([{ name: 'Texto', extensions: ['txt', 'csv'] }]));
    if (file) setForm((f) => ({ ...f, proxiesText: file.content }));
  };
  const submit = async () => {
    setBusy(true);
    const r = await run(() => api.bulkCreate({ ...form, count: Number(form.count), folderId: form.folderId || null, workspaceId }));
    setBusy(false);
    if (r) onDone(r);
  };
  const lines = form.proxiesText.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).length;
  return (
    <Modal
      title={t('bulk.title')}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !(Number(form.count) > 0)}>
            {busy ? '…' : `${t('action.create')} ${form.count}`}
          </button>
        </>
      }
    >
      <div className="form-grid two">
        <Field label={t('bulk.count')}>
          <input type="number" min={1} max={1000} value={form.count} onChange={set('count')} />
        </Field>
        <Field label={t('bulk.prefix')}>
          <input value={form.namePrefix} onChange={set('namePrefix')} />
        </Field>
        <Field label={t('purpose.label')}>
          <select value={form.purpose} onChange={(e) => setForm((f) => ({ ...f, purpose: e.target.value }))}>
            {['general', 'facebook', 'instagram', 'tiktok', 'youtube', 'x'].map((k) => (
              <option key={k} value={k}>
                {t(`purpose.${k}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('form.os')}>
          <select value={form.os} onChange={set('os')}>
            {OS.map((o) => (
              <option key={o} value={o}>
                {osLabel(o)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('form.folder')}>
          <select value={form.folderId} onChange={set('folderId')}>
            <option value="">{t('folders.none')}</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('form.tags')}>
          <input value={form.tags} onChange={set('tags')} />
        </Field>
        <Field label={t('bulk.proxyType')}>
          <select value={form.proxyType} onChange={set('proxyType')}>
            <option value="http">HTTP</option>
            <option value="https">HTTPS</option>
            <option value="socks5">SOCKS5</option>
          </select>
        </Field>
      </div>
      <Field label={`${t('bulk.proxies')}${lines ? ` (${lines})` : ''}`} help={t('proxies.importHelp')}>
        <textarea rows={7} className="mono" value={form.proxiesText} onChange={set('proxiesText')} />
      </Field>
      <button className="btn btn-small" onClick={fromFile}>
        {t('action.fromFile')}
      </button>
    </Modal>
  );
}
