/**
 * Web wallet popup provider, wallet side (P08 §4, 02 §5): `wallet.{DOMAIN}/connect?origin=…`
 * opened by a dApp with `connectWallet('degen-web')`. Messages are accepted only from the opener
 * window with exactly the `?origin=` origin, and answers are posted only to that origin.
 */
import type { WalletView } from '../backend.ts';
import { canonicalOrigin } from '../permissions.ts';
import {
  WEB_WALLET_PROTOCOL,
  WEB_WALLET_PROTOCOL_VERSION,
  isWebWalletMessage,
  toErrorJson,
  type ProviderEvent,
  type WebWalletMessage,
} from '../provider/protocol.ts';

export interface PopupEngine {
  handleProviderRequest(origin: string, method: string, params: unknown): Promise<unknown>;
  getState(): Promise<WalletView>;
  subscribe(cb: (view: WalletView) => void): () => void;
}

/** Parses `?origin=`: an http(s) origin, nothing else. */
export function parseConnectOrigin(search: string): string | null {
  const raw = new URLSearchParams(search).get('origin');
  if (!raw) return null;
  try {
    const o = canonicalOrigin(raw);
    return o === raw.replace(/\/+$/, '') && (o.startsWith('https://') || o.startsWith('http://'))
      ? o
      : null;
  } catch {
    return null;
  }
}

export interface PopupBridge {
  /** Pass as the engine's `onProviderEvent`. */
  emit(event: ProviderEvent, payload: unknown, origins: string[]): void;
  /** Starts answering once the wallet exists; returns false when there is no opener to talk to. */
  start(engine: PopupEngine): boolean;
  stop(): void;
}

export function createPopupBridge({
  origin,
  win = window,
}: {
  origin: string;
  win?: Window;
}): PopupBridge {
  const opener = win.opener as Window | null;
  let stopped = false;
  let offState: (() => void) | null = null;
  let onMessage: ((ev: MessageEvent) => void) | null = null;
  const post = (m: WebWalletMessage) => {
    if (stopped || !opener || opener.closed) return;
    try {
      opener.postMessage(m, origin);
    } catch {
      // The opener navigated to another origin: drop the message.
    }
  };
  const base = { protocol: WEB_WALLET_PROTOCOL, v: WEB_WALLET_PROTOCOL_VERSION } as const;

  return {
    emit(event, payload, origins) {
      if (origins.includes(origin)) post({ ...base, type: 'event', event, payload });
    },
    start(engine) {
      if (!opener) return false;
      onMessage = (ev: MessageEvent) => {
        if (ev.origin !== origin || ev.source !== opener) return;
        if (!isWebWalletMessage(ev.data) || ev.data.type !== 'request') return;
        const { id, method, params } = ev.data;
        if (typeof id !== 'string' || id.length > 64 || typeof method !== 'string') return;
        engine.handleProviderRequest(origin, method, params).then(
          (result) => post({ ...base, type: 'response', id, result: result ?? null }),
          (e: unknown) => post({ ...base, type: 'response', id, error: toErrorJson(e) }),
        );
      };
      win.addEventListener('message', onMessage);
      // Say ready only when a wallet exists: onboarding happens in this window first.
      let announced = false;
      const check = (v: WalletView) => {
        if (!announced && v.status !== 'empty') {
          announced = true;
          post({ ...base, type: 'ready' });
        }
      };
      offState = engine.subscribe(check);
      void engine.getState().then(check);
      return true;
    },
    stop() {
      stopped = true;
      offState?.();
      if (onMessage) win.removeEventListener('message', onMessage);
    },
  };
}
