/**
 * The page side of `window.degen` (02 §5). Runs in the page's main world (extension content
 * script with `world: 'MAIN'`). It holds no secrets and makes no decisions: every call becomes a
 * request to the wallet, which checks the origin, permissions and asks the user.
 */
import type { DegenProvider } from '@degen/types';
import { PROVIDER_ICON_DATA_URL } from './icon.ts';
import {
  CONTENT_READY,
  CONTENT_TARGET,
  INPAGE_TARGET,
  PROVIDER_EVENTS,
  fromErrorJson,
  randomId,
  type PageRequest,
  type PageResponse,
  type ProviderEvent,
} from './protocol.ts';
import { PROVIDER_NAME, PROVIDER_RDNS } from '../constants.ts';

export interface ProviderTransport {
  request(method: string, params?: unknown): Promise<unknown>;
  onEvent(cb: (event: ProviderEvent, payload: unknown) => void): () => void;
}

/** A `DegenProvider` over any transport (content script bridge, tests). */
export function createProvider(transport: ProviderTransport, version: string): DegenProvider {
  const listeners: Record<ProviderEvent, Set<(payload: unknown) => void>> = {
    accountChanged: new Set(),
    disconnect: new Set(),
    chainChanged: new Set(),
  };
  transport.onEvent((event, payload) => {
    for (const cb of listeners[event] ?? []) {
      try {
        cb(payload);
      } catch (e) {
        console.error('degen provider listener failed', e);
      }
    }
  });
  const provider: DegenProvider = {
    isDegen: true,
    version,
    connect: (opts) =>
      transport.request('connect', opts ?? {}) as ReturnType<DegenProvider['connect']>,
    disconnect: async () => {
      await transport.request('disconnect');
    },
    getAccount: () => transport.request('getAccount') as ReturnType<DegenProvider['getAccount']>,
    signAndBroadcast: (req) =>
      transport.request('signAndBroadcast', req) as ReturnType<DegenProvider['signAndBroadcast']>,
    signDirect: (req) =>
      transport.request('signDirect', req) as ReturnType<DegenProvider['signDirect']>,
    signArbitrary: (req) =>
      transport.request('signArbitrary', req) as ReturnType<DegenProvider['signArbitrary']>,
    on: (event, cb) => {
      if (!(PROVIDER_EVENTS as readonly string[]).includes(event)) return () => undefined;
      listeners[event].add(cb);
      return () => listeners[event].delete(cb);
    },
  };
  return Object.freeze(provider);
}

/** page ⇄ content script transport over `window.postMessage` with a per-page channel nonce. */
export function windowTransport(win: Window = window): ProviderTransport {
  const channel = randomId(16);
  const pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  const eventListeners = new Set<(event: ProviderEvent, payload: unknown) => void>();
  const targetOrigin = win.location.origin === 'null' ? '*' : win.location.origin;

  win.addEventListener('message', (ev: MessageEvent) => {
    if (ev.source !== win) return;
    const d = ev.data as PageResponse | null;
    if (d && d.target === INPAGE_TARGET && (d as { type?: unknown }).type === CONTENT_READY) {
      post({ target: CONTENT_TARGET, channel, id: 'hello', method: 'hello' });
      return;
    }
    if (!d || d.target !== INPAGE_TARGET || d.channel !== channel) return;
    if ('event' in d) {
      if ((PROVIDER_EVENTS as readonly string[]).includes(d.event)) {
        for (const cb of eventListeners) cb(d.event, d.payload);
      }
      return;
    }
    const p = pending.get(d.id);
    if (!p) return;
    pending.delete(d.id);
    if ('error' in d) p.reject(fromErrorJson(d.error));
    else p.resolve(d.result);
  });

  const post = (msg: PageRequest) => win.postMessage(msg, targetOrigin);
  // Tell the content script our channel so events can reach us before the first request.
  post({ target: CONTENT_TARGET, channel, id: 'hello', method: 'hello' });

  return {
    request(method, params) {
      const id = randomId(12);
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        post({ target: CONTENT_TARGET, channel, id, method, params });
      });
    },
    onEvent(cb) {
      eventListeners.add(cb);
      return () => eventListeners.delete(cb);
    },
  };
}

export interface ProviderInfo {
  name: string;
  icon: string;
  rdns: string;
}

export const PROVIDER_INFO: ProviderInfo = Object.freeze({
  name: PROVIDER_NAME,
  icon: PROVIDER_ICON_DATA_URL,
  rdns: PROVIDER_RDNS,
});

/**
 * Exposes the provider: `window.degen` (when free) and the discovery events of 02 §5 —
 * `degen:announceProvider` now and on every `degen:requestProvider`.
 */
export function announceProvider(
  provider: DegenProvider,
  win: Window = window,
  info: ProviderInfo = PROVIDER_INFO,
): void {
  const w = win as Window & { degen?: DegenProvider };
  if (!w.degen) {
    try {
      Object.defineProperty(w, 'degen', {
        value: provider,
        writable: false,
        configurable: false,
        enumerable: true,
      });
    } catch {
      // Another wallet claimed the global: discovery below still works.
    }
  }
  const announce = () =>
    win.dispatchEvent(
      new CustomEvent('degen:announceProvider', { detail: Object.freeze({ info, provider }) }),
    );
  win.addEventListener('degen:requestProvider', announce);
  announce();
}
