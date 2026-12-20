import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { cn } from '../lib/cn';
import { MOTION } from '../tokens';
import { Spinner } from './Button';
import { unbracket } from '../lib/label';

export type ToastKind = 'info' | 'success' | 'error' | 'pending';

export interface ToastAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface ToastData {
  id: string;
  kind: ToastKind;
  title: ReactNode;
  description?: ReactNode;
  action?: ToastAction;
  /** ms until auto-dismiss; 0 = sticky (pending tx) */
  duration: number;
  /** small mono label in the corner, e.g. `TX` */
  mark?: string;
}

export type ToastInput = Omit<ToastData, 'id' | 'kind' | 'duration'> & {
  kind?: ToastKind;
  duration?: number;
  id?: string;
};

const DEFAULT_DURATION: Record<ToastKind, number> = {
  info: 4000,
  success: 5000,
  error: 8000,
  pending: 0,
};
const MAX_TOASTS = 4;

let toasts: ToastData[] = [];
const subs = new Set<() => void>();
let seq = 0;

function emit() {
  subs.forEach((s) => s());
}

function upsert(input: ToastInput): string {
  const kind = input.kind ?? 'info';
  const id = input.id ?? `t${++seq}`;
  const data: ToastData = {
    ...input,
    id,
    kind,
    duration: input.duration ?? DEFAULT_DURATION[kind],
  };
  const i = toasts.findIndex((t) => t.id === id);
  toasts =
    i >= 0 ? toasts.map((t) => (t.id === id ? data : t)) : [...toasts, data].slice(-MAX_TOASTS);
  emit();
  return id;
}

/** Shows a toast; returns its id. Call `toast.update(id, …)` to morph it (e.g. pending → done). */
export function toast(input: ToastInput | string): string {
  return upsert(typeof input === 'string' ? { title: input } : input);
}
toast.info = (title: ReactNode, o: Omit<ToastInput, 'title' | 'kind'> = {}) =>
  upsert({ ...o, title, kind: 'info' });
toast.success = (title: ReactNode, o: Omit<ToastInput, 'title' | 'kind'> = {}) =>
  upsert({ ...o, title, kind: 'success' });
toast.error = (title: ReactNode, o: Omit<ToastInput, 'title' | 'kind'> = {}) =>
  upsert({ ...o, title, kind: 'error' });
toast.pending = (title: ReactNode, o: Omit<ToastInput, 'title' | 'kind'> = {}) =>
  upsert({ ...o, title, kind: 'pending' });
toast.update = (id: string, patch: Partial<ToastInput>) => {
  const cur = toasts.find((t) => t.id === id);
  if (!cur) return id;
  const kind = patch.kind ?? cur.kind;
  return upsert({
    ...cur,
    ...patch,
    id,
    kind,
    duration: patch.duration ?? (patch.kind ? DEFAULT_DURATION[kind] : cur.duration),
  });
};
toast.dismiss = (id?: string) => {
  toasts = id ? toasts.filter((t) => t.id !== id) : [];
  emit();
};

function subscribe(cb: () => void) {
  subs.add(cb);
  return () => subs.delete(cb);
}

export function useToasts(): ToastData[] {
  return useSyncExternalStore(
    subscribe,
    () => toasts,
    () => toasts,
  );
}

const ICON: Record<ToastKind, ReactNode> = {
  info: <Info size={18} strokeWidth={1.5} />,
  success: <CircleCheck size={18} strokeWidth={1.5} />,
  error: <CircleAlert size={18} strokeWidth={1.5} />,
  pending: <Spinner label="Pending" />,
};

function ToastItem({ t }: { t: ToastData }) {
  const reduce = useReducedMotion();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = () => {
    if (t.duration > 0) timer.current = setTimeout(() => toast.dismiss(t.id), t.duration);
  };
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
  };
  useEffect(() => {
    start();
    return stop;
    // restart when the toast morphs (pending → confirmed)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.kind, t.duration, t.id]);
  return (
    <motion.li
      layout={!reduce}
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: reduce ? 0 : MOTION.micro / 1000 } }}
      transition={{ duration: reduce ? 0 : MOTION.panel / 1000, ease: MOTION.easeArray }}
      className={cn('dg-toast', `dg-toast--${t.kind}`)}
      onMouseEnter={stop}
      onMouseLeave={start}
      onFocus={stop}
      onBlur={start}
    >
      <span className="dg-toast__icon">{ICON[t.kind]}</span>
      <div className="dg-toast__body" role={t.kind === 'error' ? 'alert' : undefined}>
        <div className="dg-toast__title">{t.title}</div>
        {t.description && <div className="dg-toast__desc">{t.description}</div>}
        {t.action &&
          (t.action.href ? (
            <a
              className="dg-toast__action"
              href={t.action.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t.action.label}
            </a>
          ) : (
            <button type="button" className="dg-toast__action" onClick={t.action.onClick}>
              {t.action.label}
            </button>
          ))}
      </div>
      {t.mark && <span className="dg-toast__mark dg-mark">{unbracket(t.mark)}</span>}
      <button
        type="button"
        className="dg-toast__close"
        aria-label="Dismiss"
        onClick={() => toast.dismiss(t.id)}
      >
        <X size={14} strokeWidth={1.5} />
      </button>
    </motion.li>
  );
}

/**
 * Toast region. The live region is persistent (screen readers only announce changes inside a region
 * that already exists): pending → confirmed updates are read politely, errors use role=alert.
 * Rendered once by <AppShell/>; render it yourself outside the shell.
 */
export function Toaster({ className }: { className?: string }) {
  const list = useToasts();
  return (
    <section
      className={cn('dg-toaster', className)}
      aria-label="Notifications"
      aria-live="polite"
      aria-relevant="additions text"
    >
      <ol className="dg-toaster__list">
        <AnimatePresence initial={false}>
          {list.map((t) => (
            <ToastItem key={t.id} t={t} />
          ))}
        </AnimatePresence>
      </ol>
    </section>
  );
}
