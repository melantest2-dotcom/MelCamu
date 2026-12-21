import { createPortal } from 'react-dom';
import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useI18n } from './i18n.js';

// ---------- avisos ----------

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setItems((l) => [...l, { id, text, kind }]);
    setTimeout(() => setItems((l) => l.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((x) => (
          <div key={x.id} className={`toast toast-${x.kind}`}>
            {x.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Ejecuta una acción y muestra el error como aviso si falla. */
export function useAction() {
  const toast = useToast();
  return useCallback(
    async (fn, okText) => {
      try {
        const r = await fn();
        if (okText) toast(okText, 'ok');
        return r;
      } catch (e) {
        toast(e.message, 'error');
        return undefined;
      }
    },
    [toast],
  );
}

// ---------- pedir un texto (Electron no admite window.prompt) ----------

const PromptCtx = createContext(async () => null);
export const usePrompt = () => useContext(PromptCtx);

export function PromptProvider({ children }) {
  const { t } = useI18n();
  const [req, setReq] = useState(null);
  const ask = useCallback(
    (title, initial = '') => new Promise((resolve) => setReq({ title, value: initial, resolve })),
    [],
  );
  const close = (value) => {
    req?.resolve(value);
    setReq(null);
  };
  return (
    <PromptCtx.Provider value={ask}>
      {children}
      {req && (
        <Modal
          title={req.title}
          onClose={() => close(null)}
          footer={
            <>
              <button className="btn" onClick={() => close(null)}>
                {t('action.cancel')}
              </button>
              <button className="btn btn-primary" onClick={() => close(req.value)}>
                {t('action.save')}
              </button>
            </>
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              close(req.value);
            }}
          >
            <input autoFocus value={req.value} onChange={(e) => setReq({ ...req, value: e.target.value })} aria-label={req.title} />
          </form>
        </Modal>
      )}
    </PromptCtx.Provider>
  );
}

// ---------- ventana modal ----------

export function Modal({ title, onClose, children, footer, wide, xl }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''} ${xl ? 'modal-xl' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar">
            ×
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

// ---------- menú de acciones ----------

/**
 * Menú de acciones. Se dibuja directamente en <body> (portal) con posición fija: dentro de la tabla
 * lo recortaría su recuadro (con backdrop-filter, «fixed» queda relativo a la tabla). Se abre hacia
 * arriba si no cabe debajo del botón y, si es más alto que la ventana, se desplaza.
 */
export function Menu({ label = '⋯', items }) {
  const [pos, setPos] = useState(null); // null = cerrado
  const ref = useRef(null);
  const btn = useRef(null);
  const listRef = useRef(null);
  const open = pos !== null;

  const toggle = () => {
    if (open) return setPos(null);
    const r = btn.current.getBoundingClientRect();
    setPos({ right: window.innerWidth - r.right, top: r.bottom + 4, bottomEdge: r.top - 4 });
  };

  useEffect(() => {
    if (!open) return;
    // Si el menú no cabe debajo, se coloca encima del botón.
    const el = listRef.current;
    if (el && pos.top + el.offsetHeight > window.innerHeight - 8 && !pos.flipped) {
      setPos((p) => ({ ...p, top: Math.max(8, p.bottomEdge - el.offsetHeight), flipped: true }));
    }
    const close = (e) => !ref.current?.contains(e.target) && !listRef.current?.contains(e.target) && setPos(null);
    const closeNow = () => setPos(null);
    const onKey = (e) => e.key === 'Escape' && setPos(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('resize', closeNow);
    window.addEventListener('scroll', closeNow, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('resize', closeNow);
      window.removeEventListener('scroll', closeNow, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, pos]);

  return (
    <div className="menu" ref={ref}>
      <button ref={btn} className="icon-btn" onClick={toggle} aria-haspopup="menu" aria-expanded={open}>
        {label}
      </button>
      {open &&
        createPortal(
          <div ref={listRef} className="menu-list" role="menu" style={{ position: 'fixed', top: pos.top, right: pos.right, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}>
            {items.filter(Boolean).map((it, i) =>
              it === '-' ? (
                <hr key={`sep-${i}`} />
              ) : (
                <button
                  key={it.label}
                  role="menuitem"
                  className={it.danger ? 'danger' : ''}
                  disabled={it.disabled}
                  onClick={() => {
                    setPos(null);
                    it.onClick();
                  }}
                >
                  {it.label}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function Field({ label, help, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {help && <span className="field-help">{help}</span>}
    </label>
  );
}

export function StatusBadge({ status, t }) {
  return <span className={`badge badge-${status}`}>{t(`status.${status}`)}</span>;
}

export const osLabel = (os) => ({ windows: 'Windows', macos: 'macOS', linux: 'Linux' })[os] || os;

export function formatDate(iso, lang) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(lang === 'en' ? 'en-US' : 'es-PE', { dateStyle: 'short', timeStyle: 'short' });
}

export async function copy(text) {
  await navigator.clipboard.writeText(text);
}
