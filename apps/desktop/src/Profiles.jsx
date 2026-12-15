import { useEffect, useMemo, useState } from 'react';
import { ProfileMark } from './icons.jsx';
import { api } from './api.js';
import { useI18n } from './i18n.js';
import { Menu, StatusBadge, useAction, useToast, osLabel, formatDate, copy, Modal } from './ui.jsx';
import { BulkForm } from './ProfileForm.jsx';
import { ProfileForm } from './ProfileEditor.jsx';
import { ExportDialog } from './Backup.jsx';

export function Profiles({ profiles, folders, proxies, extensions, folderFilter, space, workspace, workspaces, cloud, reload, pull, intent }) {
  const { t, lang } = useI18n();
  const run = useAction();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [editing, setEditing] = useState(null); // null | 'new' | profile
  const [bulkOpen, setBulkOpen] = useState(false);
  const [pending, setPending] = useState(new Set());
  const [moveOpen, setMoveOpen] = useState(null); // 'folder' | 'proxy'
  const [uploading, setUploading] = useState(null); // perfil local a subir a la nube
  const [exporting, setExporting] = useState(null); // ids de perfiles a exportar a archivo
  // Pedido desde Inicio: abrir «nuevo perfil», «crear en lote» o buscar.
  useEffect(() => {
    if (!intent) return;
    if (intent.kind === 'new') setEditing('new');
    if (intent.kind === 'bulk') setBulkOpen(true);
    if (intent.kind === 'search') setQ(intent.q || '');
  }, [intent]);
  const workspaceId = space !== 'local' ? space : undefined;
  const isOwner = workspace?.role === 'owner';
  const lockedByOther = (p) => p.cloud?.lock && !(p.cloud.lock.userId === cloud?.userId && p.status !== 'stopped');

  const folderName = (id) => folders.find((f) => f.id === id)?.name || '';
  const proxyById = useMemo(() => Object.fromEntries(proxies.map((p) => [p.id, p])), [proxies]);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return profiles.filter((p) => {
      if (folderFilter === 'none' && p.folderId) return false;
      if (folderFilter && folderFilter !== 'none' && p.folderId !== folderFilter) return false;
      if (needle && !`${p.name} ${p.notes} ${p.tags.join(' ')}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [profiles, folderFilter, q]);

  const allChecked = visible.length > 0 && visible.every((p) => selected.has(p.id));
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(visible.map((p) => p.id)));
  const toggle = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const withPending = async (ids, fn) => {
    setPending((s) => new Set([...s, ...ids]));
    try {
      await fn();
    } finally {
      setPending((s) => new Set([...s].filter((x) => !ids.includes(x))));
      reload();
    }
  };

  const start = (p) => withPending([p.id], () => run(() => api.start(p.id)));
  const stop = (p) => withPending([p.id], () => run(() => api.stop(p.id)));

  const selectedList = profiles.filter((p) => selected.has(p.id));
  const bulk = async (fn) => {
    const ids = selectedList.map((p) => p.id);
    await withPending(ids, async () => {
      // De 4 en 4 para no saturar el equipo al abrir muchos navegadores.
      for (let i = 0; i < ids.length; i += 4) {
        await Promise.all(ids.slice(i, i + 4).map((id) => run(() => fn(id))));
      }
    });
  };

  const exportCookies = async (p, format) => {
    const r = await run(() => api.exportCookies(p.id, format));
    if (!r) return;
    const ext = format === 'netscape' ? 'txt' : 'json';
    const saved = await run(() => window.melcamu.saveFile(`${p.name}-cookies.${ext}`, r.data));
    if (saved) toast(saved, 'ok');
  };
  const importCookies = async (p) => {
    const file = await run(() => window.melcamu.openFile([{ name: 'Cookies', extensions: ['json', 'txt'] }]));
    if (!file) return;
    const r = await run(() => api.importCookies(p.id, file.content));
    if (r) toast(`${r.imported} cookies`, 'ok');
  };

  const rowMenu = (p) => [
    { label: t('action.edit'), onClick: () => setEditing(p) },
    !p.cloud &&
      cloud?.connected &&
      workspaces.length > 0 && { label: t('cloud.upload'), disabled: p.status !== 'stopped', onClick: () => setUploading(p) },
    p.cloud &&
      isOwner &&
      p.cloud.lock &&
      p.status === 'stopped' && {
        label: t('cloud.unlock'),
        onClick: async () => confirm(t('cloud.unlockConfirm')) && (await run(() => api.unlock(p.id))) && reload(),
      },
    { label: t('action.clone'), onClick: async () => (await run(() => api.cloneProfile(p.id))) && reload() },
    p.status === 'running' && {
      label: t('action.copyWs'),
      onClick: async () => {
        const list = await run(() => api.running());
        const ws = list?.find((x) => x.id === p.id)?.wsEndpoint;
        if (ws) {
          await copy(ws);
          toast(t('common.copied'), 'ok');
        }
      },
    },
    '-',
    { label: t('action.importCookies'), onClick: () => importCookies(p) },
    { label: t('action.exportJson'), onClick: () => exportCookies(p, 'json') },
    { label: t('action.exportNetscape'), onClick: () => exportCookies(p, 'netscape') },
    '-',
    {
      label: t('action.newFingerprint'),
      disabled: p.status !== 'stopped',
      onClick: async () => (await run(() => api.regenerate(p.id), t('action.newFingerprint'))) && reload(),
    },
    ...(p.cloud ? [] : [{ label: t('action.exportProfile'), onClick: () => setExporting([p.id]) }]),
    { label: t('action.delete'), danger: true, onClick: async () => (await run(() => api.trashProfile(p.id))) && reload() },
  ];

  return (
    <section className="view">
      <div className="toolbar">
        <input className="search" placeholder={t('profiles.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="spacer" />
        {workspaceId && (
          <button className="btn" onClick={pull}>
            ⟳ {t('cloud.sync')}
          </button>
        )}
        <button className="btn" onClick={() => setBulkOpen(true)}>
          {t('profiles.bulk')}
        </button>
        <button className="btn btn-primary" onClick={() => setEditing('new')}>
          + {t('profiles.new')}
        </button>
      </div>

      {selected.size > 0 && (
        <div className="selection-bar">
          <strong>{t('bulk.selected', { n: selected.size })}</strong>
          <button className="btn btn-small" onClick={() => bulk((id) => api.start(id))}>
            {t('action.start')}
          </button>
          <button className="btn btn-small" onClick={() => bulk((id) => api.stop(id))}>
            {t('action.stop')}
          </button>
          <button className="btn btn-small" onClick={() => setMoveOpen('folder')}>
            {t('action.moveTo')}
          </button>
          <button className="btn btn-small" onClick={() => setMoveOpen('proxy')}>
            {t('action.setProxy')}
          </button>
          <button className="btn btn-small" disabled={!selectedList.some((p) => !p.cloud)} onClick={() => setExporting(selectedList.filter((p) => !p.cloud).map((p) => p.id))}>
            {t('action.exportShort')}
          </button>
          <button
            className="btn btn-small btn-danger"
            onClick={async () => {
              await bulk((id) => api.trashProfile(id));
              setSelected(new Set());
            }}
          >
            {t('action.delete')}
          </button>
          <button className="btn btn-small btn-ghost" onClick={() => setSelected(new Set())}>
            ×
          </button>
        </div>
      )}

      {visible.length === 0 ? (
        <div className="empty">{profiles.length ? t('profiles.emptyFilter') : t('profiles.empty')}</div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="col-check">
                  <input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label="Seleccionar todo" />
                </th>
                <th>{t('col.name')}</th>
                <th>{t('col.folder')}</th>
                <th>{t('col.os')}</th>
                <th>{t('col.proxy')}</th>
                <th>{t('col.status')}</th>
                <th>{t('col.lastOpened')}</th>
                <th>{t('col.notes')}</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => {
                const px = p.proxy || (p.proxyId ? proxyById[p.proxyId] : null);
                const status = pending.has(p.id) && p.status === 'stopped' ? 'starting' : p.status;
                const busyElsewhere = p.status === 'stopped' && lockedByOther(p);
                return (
                  <tr key={p.id} className={selected.has(p.id) ? 'is-selected' : ''}>
                    <td className="col-check">
                      <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={p.name} />
                    </td>
                    <td>
                      <button className="link name-cell" onClick={() => setEditing(p)}>
                        <ProfileMark profile={p} />
                        {p.name}
                        {p.tags.map((tag) => (
                          <span key={tag} className="tag">
                            {tag}
                          </span>
                        ))}
                      </button>
                    </td>
                    <td className="muted">{folderName(p.folderId)}</td>
                    <td>{osLabel(p.os)}</td>
                    <td className="mono small">
                      {px ? (
                        <>
                          {px.host}:{px.port}
                          {px.status?.country && <span className="country">{px.status.country}</span>}
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>
                      {busyElsewhere ? (
                        <span className="badge badge-locked" title={p.cloud.lock.deviceName}>
                          {t('cloud.inUseBy', { who: p.cloud.lock.email })}
                        </span>
                      ) : (
                        <StatusBadge status={status} t={t} />
                      )}
                      {p.cloud?.lastSyncError && (
                        <span className="sync-error" title={t('cloud.syncError', { error: p.cloud.lastSyncError })}>
                          ⚠
                        </span>
                      )}
                    </td>
                    <td className="muted small">{p.lastOpenedAt ? formatDate(p.lastOpenedAt, lang) : t('common.never')}</td>
                    <td className="notes-cell muted" title={p.notes}>
                      {p.notes}
                    </td>
                    <td className="col-actions">
                      {p.status === 'running' ? (
                        <button className="btn btn-small" disabled={pending.has(p.id)} onClick={() => stop(p)}>
                          {t('action.stop')}
                        </button>
                      ) : (
                        <button
                          className="btn btn-small btn-primary"
                          disabled={pending.has(p.id) || p.status === 'syncing' || busyElsewhere}
                          onClick={() => start(p)}
                        >
                          {t('action.start')}
                        </button>
                      )}
                      <Menu items={rowMenu(p)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <ProfileForm
          profile={editing === 'new' ? null : editing}
          folders={folders}
          proxies={proxies}
          extensions={extensions}
          workspaceId={workspaceId}
          defaultFolderId={folderFilter && folderFilter !== 'none' ? folderFilter : ''}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
      {bulkOpen && (
        <BulkForm
          folders={folders}
          workspaceId={workspaceId}
          defaultFolderId={folderFilter && folderFilter !== 'none' ? folderFilter : ''}
          onClose={() => setBulkOpen(false)}
          onDone={(r) => {
            setBulkOpen(false);
            toast(t('bulk.result', { n: r.created.length }), 'ok');
            if (r.proxyErrors.length) toast(t('bulk.proxyErrors', { n: r.proxyErrors.length }), 'error');
            reload();
          }}
        />
      )}
      {uploading && (
        <UploadDialog
          profile={uploading}
          workspaces={workspaces}
          onClose={() => setUploading(null)}
          onDone={() => {
            setUploading(null);
            toast(t('cloud.uploaded', { name: uploading.name }), 'ok');
            reload();
          }}
        />
      )}
      {moveOpen && (
        <AssignDialog
          kind={moveOpen}
          folders={folders}
          proxies={proxies}
          onClose={() => setMoveOpen(null)}
          onApply={async (value) => {
            setMoveOpen(null);
            const key = moveOpen === 'folder' ? 'folderId' : 'proxyId';
            await bulk((id) => api.updateProfile(id, { [key]: value || null }));
          }}
        />
      )}
      {exporting && <ExportDialog initialIds={exporting} onClose={() => setExporting(null)} />}
    </section>
  );
}

function UploadDialog({ profile, workspaces, onClose, onDone }) {
  const { t } = useI18n();
  const run = useAction();
  const [ws, setWs] = useState(workspaces[0]?.id || '');
  const [folders, setFolders] = useState([]);
  const [folderId, setFolderId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!ws) return;
    api.cloudFolders(ws).then(setFolders).catch(() => setFolders([]));
    setFolderId('');
  }, [ws]);
  return (
    <Modal
      title={t('cloud.uploadTitle')}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            className="btn btn-primary"
            disabled={!ws || busy}
            onClick={async () => {
              setBusy(true);
              const r = await run(() => api.uploadToCloud(profile.id, ws, folderId || null));
              setBusy(false);
              if (r) onDone();
            }}
          >
            {busy ? '…' : t('action.save')}
          </button>
        </>
      }
    >
      <p className="help">
        <strong>{profile.name}</strong> — {t('cloud.uploadHelp')}
      </p>
      <select value={ws} onChange={(e) => setWs(e.target.value)}>
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            ☁ {w.name}
          </option>
        ))}
      </select>
      <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
        <option value="">{t('folders.none')}</option>
        {folders.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    </Modal>
  );
}

function AssignDialog({ kind, folders, proxies, onClose, onApply }) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  return (
    <Modal
      title={kind === 'folder' ? t('action.moveTo') : t('action.setProxy')}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button className="btn btn-primary" onClick={() => onApply(value)}>
            {t('action.save')}
          </button>
        </>
      }
    >
      <select value={value} onChange={(e) => setValue(e.target.value)} autoFocus>
        <option value="">{kind === 'folder' ? t('folders.none') : t('form.noProxy')}</option>
        {(kind === 'folder' ? folders : proxies).map((x) => (
          <option key={x.id} value={x.id}>
            {kind === 'folder' ? x.name : `${x.type}://${x.host}:${x.port}`}
          </option>
        ))}
      </select>
    </Modal>
  );
}
