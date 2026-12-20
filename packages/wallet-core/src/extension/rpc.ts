/**
 * Extension UI ⇄ background: the popup, full tab and approval window talk to the engine in the
 * service worker over a `chrome.runtime` Port. Only methods of `WalletBackend` pass; the server
 * pushes every new view. A heartbeat keeps the worker awake while a wallet window is open.
 */
import type { WalletBackend, WalletView } from '../backend.ts';
import { randomId } from '../provider/protocol.ts';
import type { PortLike } from './ports.ts';

export const UI_PORT = 'degen-wallet:ui';
export const HEARTBEAT_MS = 20_000;

/** Every callable method (subscribe is the push channel itself). */
export const BACKEND_METHODS = [
  'getState',
  'createWallet',
  'unlock',
  'lock',
  'touch',
  'resetWallet',
  'changePassword',
  'revealSecret',
  'addAccount',
  'importAccount',
  'renameAccount',
  'setAccountHidden',
  'selectAccount',
  'updateSettings',
  'revokeSite',
  'refreshBlocklist',
  'prepareTx',
  'executeTx',
  'discardTx',
  'approveRequest',
  'rejectRequest',
] as const satisfies ReadonlyArray<Exclude<keyof WalletBackend, 'subscribe'>>;

export type BackendMethod = (typeof BACKEND_METHODS)[number];

interface ErrorJson {
  message: string;
  code?: string | number;
}

type UiRequest =
  { type: 'call'; id: string; method: BackendMethod; args: unknown[] } | { type: 'ping' };
type UiMessage =
  | { type: 'result'; id: string; result: unknown }
  | { type: 'error'; id: string; error: ErrorJson }
  | { type: 'state'; view: WalletView };

const isMethod = (m: unknown): m is BackendMethod =>
  typeof m === 'string' && (BACKEND_METHODS as readonly string[]).includes(m);

function errorJson(e: unknown): ErrorJson {
  const code = (e as { code?: unknown })?.code;
  return {
    message: e instanceof Error ? e.message : 'Request failed',
    ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
  };
}

export class RemoteError extends Error {
  readonly code: string | number | undefined;
  constructor(e: ErrorJson) {
    super(e.message);
    this.name = 'RemoteError';
    this.code = e.code;
  }
}

/** Background side: answers one UI port. The caller has already checked the port's sender. */
export function serveUiPort(port: PortLike, backend: WalletBackend): void {
  const post = (m: UiMessage) => {
    try {
      port.postMessage(m);
    } catch {
      // The window closed mid-call.
    }
  };
  const off = backend.subscribe((view) => post({ type: 'state', view }));
  const onMessage = (raw: unknown) => {
    const m = raw as UiRequest | null;
    if (!m || typeof m !== 'object' || m.type !== 'call') return;
    if (typeof m.id !== 'string' || !isMethod(m.method) || !Array.isArray(m.args)) return;
    const fn = backend[m.method] as (...args: unknown[]) => Promise<unknown>;
    Promise.resolve()
      .then(() => fn.apply(backend, m.args))
      .then(
        (result) => post({ type: 'result', id: m.id, result: result ?? null }),
        (e: unknown) => post({ type: 'error', id: m.id, error: errorJson(e) }),
      );
  };
  port.onMessage.addListener(onMessage);
  port.onDisconnect.addListener(() => {
    off();
    port.onMessage.removeListener(onMessage);
  });
}

export interface RuntimeBackend extends WalletBackend {
  /** Stops the heartbeat and closes the port. */
  close(): void;
}

/** UI side: a `WalletBackend` that forwards every call to the background. Reconnects lazily. */
export function createRuntimeBackend(
  connect: () => PortLike,
  heartbeatMs = HEARTBEAT_MS,
): RuntimeBackend {
  let port: PortLike | null = null;
  const pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  const listeners = new Set<(v: WalletView) => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const onMessage = (raw: unknown) => {
    const m = raw as UiMessage | null;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'state') {
      for (const cb of listeners) cb(m.view);
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === 'result') p.resolve(m.result);
    else p.reject(new RemoteError(m.error));
  };

  const ensure = (): PortLike => {
    if (port) return port;
    if (closed) throw new RemoteError({ message: 'Wallet window closed' });
    const p = connect();
    p.onMessage.addListener(onMessage);
    p.onDisconnect.addListener(() => {
      if (port === p) port = null;
      for (const [, q] of pending)
        q.reject(
          new RemoteError({ message: 'The wallet restarted. Try again', code: 'DISCONNECTED' }),
        );
      pending.clear();
      // Re-attach so state pushes keep coming (the worker restarts on demand).
      if (!closed && listeners.size > 0) setTimeout(() => !closed && !port && safeEnsure(), 250);
    });
    port = p;
    if (!timer && heartbeatMs > 0) {
      timer = setInterval(() => {
        try {
          port?.postMessage({ type: 'ping' } satisfies UiRequest);
        } catch {
          port = null;
        }
      }, heartbeatMs);
    }
    return p;
  };
  const safeEnsure = () => {
    try {
      const p = ensure();
      // Fetch the state after a reconnect so the UI never shows a stale view.
      const id = randomId(8);
      pending.set(id, {
        resolve: (v) => {
          for (const cb of listeners) cb(v as WalletView);
        },
        reject: () => undefined,
      });
      p.postMessage({ type: 'call', id, method: 'getState', args: [] } satisfies UiRequest);
    } catch {
      // Closed: nothing to do.
    }
  };

  const call = <T>(method: BackendMethod, ...args: unknown[]): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = randomId(8);
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      try {
        ensure().postMessage({ type: 'call', id, method, args } satisfies UiRequest);
      } catch (e) {
        pending.delete(id);
        reject(e instanceof Error ? e : new RemoteError({ message: 'Wallet unavailable' }));
      }
    });

  const backend = {
    subscribe(cb: (v: WalletView) => void) {
      listeners.add(cb);
      ensure();
      return () => {
        listeners.delete(cb);
      };
    },
    close() {
      closed = true;
      if (timer) clearInterval(timer);
      timer = null;
      port?.disconnect();
      port = null;
    },
  } as unknown as RuntimeBackend;
  for (const m of BACKEND_METHODS) {
    (backend as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[m] = (
      ...args: unknown[]
    ) => call(m, ...args);
  }
  return backend;
}
