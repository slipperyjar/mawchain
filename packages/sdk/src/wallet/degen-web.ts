/**
 * Web wallet popup provider (02 §5, P08 §4): a `DegenProvider` for dApps without the extension.
 * `connectWallet('degen-web')` opens `https://wallet.{DOMAIN}/connect?origin=<this origin>` and talks
 * to it over `postMessage`. Both sides check the exact origin and window of every message; the
 * wallet page asks the user for every connection and signature like the extension does.
 *
 * Call it from a click handler: browsers only allow `window.open` during a user gesture. The popup
 * is opened synchronously inside the first provider call; when the user closes it, pending calls
 * reject with 4900 and the next call opens it again.
 */
import { appUrl } from '@degen/config';
import { PROVIDER_ERROR_CODES, type DegenProvider } from '@degen/types';
import { WalletError } from '../errors.ts';

export const WEB_WALLET_PROTOCOL = 'degen-web-wallet';
export const WEB_WALLET_PROTOCOL_VERSION = 1;
const WINDOW_NAME = 'degen-web-wallet';
const WINDOW_FEATURES = 'popup=yes,width=400,height=700';

export type WebWalletEvent = 'accountChanged' | 'disconnect' | 'chainChanged';

export type WebWalletMessage =
  | { protocol: typeof WEB_WALLET_PROTOCOL; v: 1; type: 'ready' }
  | {
      protocol: typeof WEB_WALLET_PROTOCOL;
      v: 1;
      type: 'request';
      id: string;
      method: string;
      params?: unknown;
    }
  | {
      protocol: typeof WEB_WALLET_PROTOCOL;
      v: 1;
      type: 'response';
      id: string;
      result?: unknown;
      error?: { code: number; message: string };
    }
  | {
      protocol: typeof WEB_WALLET_PROTOCOL;
      v: 1;
      type: 'event';
      event: WebWalletEvent;
      payload: unknown;
    };

export function isWebWalletMessage(v: unknown): v is WebWalletMessage {
  const m = v as Partial<WebWalletMessage> | null;
  return (
    !!m &&
    typeof m === 'object' &&
    m.protocol === WEB_WALLET_PROTOCOL &&
    m.v === WEB_WALLET_PROTOCOL_VERSION &&
    typeof m.type === 'string'
  );
}

/** Error of a provider call, with the numeric `code` of `PROVIDER_ERROR_CODES`. */
export class ProviderCallError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'ProviderCallError';
    this.code = code;
  }
}

export interface WebWalletOptions {
  /** Base URL of the web wallet. Default: the `wallet` app of the current environment. */
  walletUrl?: string;
  /** The page window (tests). */
  win?: Window;
  /** How long to wait for the popup to say `ready`. Default 60 s. */
  readyTimeoutMs?: number;
  /** How often to check whether the user closed the popup. Default 500 ms. */
  closePollMs?: number;
}

function randomId(): string {
  const b = new Uint8Array(12);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Builds the popup provider. Nothing opens until the first call. */
export function createWebWalletProvider(opts: WebWalletOptions = {}): DegenProvider {
  const win = opts.win ?? (globalThis as unknown as { window?: Window }).window;
  if (!win) throw new WalletError('NOT_AVAILABLE', 'The web wallet needs a browser window');
  const walletBase = (opts.walletUrl ?? appUrl('wallet')).replace(/\/+$/, '');
  const walletOrigin = new URL(walletBase).origin;
  const readyTimeoutMs = opts.readyTimeoutMs ?? 60_000;

  let popup: Window | null = null;
  let ready: Promise<void> | null = null;
  let markReady: (() => void) | null = null;
  let closeTimer: ReturnType<typeof setInterval> | null = null;
  const pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  const listeners: Record<WebWalletEvent, Set<(p: unknown) => void>> = {
    accountChanged: new Set(),
    disconnect: new Set(),
    chainChanged: new Set(),
  };

  const closed = () => {
    if (closeTimer) clearInterval(closeTimer);
    closeTimer = null;
    popup = null;
    ready = null;
    markReady = null;
    for (const [id, p] of pending) {
      pending.delete(id);
      p.reject(
        new ProviderCallError(
          PROVIDER_ERROR_CODES.DISCONNECTED,
          'The web wallet window was closed',
        ),
      );
    }
  };

  win.addEventListener('message', (ev: MessageEvent) => {
    if (ev.origin !== walletOrigin || !popup || ev.source !== popup) return;
    const m = ev.data;
    if (!isWebWalletMessage(m)) return;
    if (m.type === 'ready') {
      markReady?.();
    } else if (m.type === 'response') {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(new ProviderCallError(Number(m.error.code), String(m.error.message)));
      else p.resolve(m.result);
    } else if (m.type === 'event' && listeners[m.event]) {
      for (const cb of listeners[m.event]) cb(m.payload);
    }
  });

  /** Opens (synchronously) or reuses the popup; resolves when it is ready for requests. */
  const ensurePopup = (): Promise<void> => {
    if (popup && !popup.closed && ready) return ready;
    const url = `${walletBase}/connect?origin=${encodeURIComponent(win.location.origin)}`;
    const w = win.open(url, WINDOW_NAME, WINDOW_FEATURES);
    if (!w) {
      return Promise.reject(
        new WalletError('POPUP_BLOCKED', 'Allow pop-ups for this site to use the web wallet'),
      );
    }
    popup = w;
    ready = new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => {
        reject(
          new ProviderCallError(PROVIDER_ERROR_CODES.DISCONNECTED, 'The web wallet did not open'),
        );
      }, readyTimeoutMs);
      markReady = () => {
        clearTimeout(t);
        resolve();
      };
    });
    closeTimer = setInterval(() => {
      if (!popup || popup.closed) closed();
    }, opts.closePollMs ?? 500);
    return ready;
  };

  const request = (method: string, params?: unknown): Promise<unknown> => {
    const opened = ensurePopup();
    return opened.then(
      () =>
        new Promise((resolve, reject) => {
          const target = popup;
          if (!target) {
            reject(
              new ProviderCallError(
                PROVIDER_ERROR_CODES.DISCONNECTED,
                'The web wallet window was closed',
              ),
            );
            return;
          }
          const id = randomId();
          pending.set(id, { resolve, reject });
          const msg: WebWalletMessage = {
            protocol: WEB_WALLET_PROTOCOL,
            v: WEB_WALLET_PROTOCOL_VERSION,
            type: 'request',
            id,
            method,
            params,
          };
          target.postMessage(msg, walletOrigin);
          try {
            target.focus();
          } catch {
            // Some browsers refuse focus() from a background tab; the popup is still there.
          }
        }),
    );
  };

  return Object.freeze({
    isDegen: true as const,
    version: '1',
    connect: (o?: { chainId?: string }) =>
      request('connect', o ?? {}) as ReturnType<DegenProvider['connect']>,
    disconnect: async () => {
      if (popup && !popup.closed) await request('disconnect');
    },
    getAccount: async () => {
      if (!popup || popup.closed) return null;
      return request('getAccount') as ReturnType<DegenProvider['getAccount']>;
    },
    signAndBroadcast: (req: Parameters<DegenProvider['signAndBroadcast']>[0]) =>
      request('signAndBroadcast', req) as ReturnType<DegenProvider['signAndBroadcast']>,
    signDirect: (req: Parameters<DegenProvider['signDirect']>[0]) =>
      request('signDirect', req) as ReturnType<DegenProvider['signDirect']>,
    signArbitrary: (req: Parameters<DegenProvider['signArbitrary']>[0]) =>
      request('signArbitrary', req) as ReturnType<DegenProvider['signArbitrary']>,
    on: (event: WebWalletEvent, cb: (payload: unknown) => void) => {
      if (!listeners[event]) return () => undefined;
      listeners[event].add(cb);
      return () => listeners[event].delete(cb);
    },
  });
}
