/**
 * Content script relay (isolated world): page ⇄ background. Accepts only messages from this very
 * window and origin, tagged for the content script, on the channel the page announced first.
 * It never reads or keeps secrets; the background decides everything.
 */
import type { PortLike } from '../extension/ports.ts';
import {
  CONTENT_READY,
  CONTENT_TARGET,
  INPAGE_TARGET,
  PROVIDER_EVENTS,
  ProviderErrorCode,
  type PageRequest,
  type PortMessage,
} from './protocol.ts';

const HEARTBEAT_MS = 20_000;
const MAX_PARAMS_BYTES = 256 * 1024;

export interface RelayOptions {
  win?: Window;
  /** Opens the provider port to the background (`chrome.runtime.connect`). */
  connect: () => PortLike;
  heartbeatMs?: number;
}

export function startContentRelay({
  win = window,
  connect,
  heartbeatMs = HEARTBEAT_MS,
}: RelayOptions): () => void {
  const origin = win.location.origin;
  let channel: string | null = null;
  let port: PortLike | null = null;
  /** The page holds a live connection: keep the port (events) across worker restarts. */
  let sticky = false;
  const pending = new Set<string>();

  const toPage = (m: Record<string, unknown>) => {
    if (!channel) return;
    win.postMessage({ target: INPAGE_TARGET, channel, ...m }, origin);
  };

  const onPortMessage = (raw: unknown) => {
    const m = raw as PortMessage | null;
    if (!m || typeof m !== 'object') return;
    if ('event' in m) {
      if (!(PROVIDER_EVENTS as readonly string[]).includes(m.event)) return;
      if (m.event === 'disconnect') sticky = false;
      toPage({ event: m.event, payload: m.payload });
      return;
    }
    if (typeof m.id !== 'string' || !pending.has(m.id)) return;
    pending.delete(m.id);
    if ('result' in m && m.result && typeof m.result === 'object' && 'address' in m.result)
      sticky = true;
    toPage({ ...m });
  };

  const ensurePort = (): PortLike => {
    if (port) return port;
    const p = connect();
    p.onMessage.addListener(onPortMessage);
    p.onDisconnect.addListener(() => {
      if (port === p) port = null;
      for (const id of pending) {
        toPage({
          id,
          error: {
            code: ProviderErrorCode.DISCONNECTED,
            message: 'The wallet restarted. Try again',
          },
        });
      }
      pending.clear();
      if (sticky) setTimeout(() => sticky && !port && ensurePort(), 1_000);
    });
    port = p;
    return p;
  };

  const onWindowMessage = (ev: MessageEvent) => {
    if (ev.source !== win || ev.origin !== origin) return;
    const d = ev.data as PageRequest | null;
    if (!d || typeof d !== 'object' || d.target !== CONTENT_TARGET) return;
    if (typeof d.channel !== 'string' || typeof d.id !== 'string' || typeof d.method !== 'string')
      return;
    if (d.channel.length > 64 || d.id.length > 64) return;
    if (channel === null) channel = d.channel;
    else if (d.channel !== channel) return;
    if (d.method === 'hello') return;
    let size: number;
    try {
      size = JSON.stringify(d.params ?? null).length;
    } catch {
      size = Infinity;
    }
    if (size > MAX_PARAMS_BYTES) {
      toPage({
        id: d.id,
        error: { code: ProviderErrorCode.INVALID_PARAMS, message: 'Request too large' },
      });
      return;
    }
    pending.add(d.id);
    try {
      ensurePort().postMessage({ id: d.id, method: d.method, params: d.params });
    } catch {
      port = null;
      pending.delete(d.id);
      toPage({
        id: d.id,
        error: { code: ProviderErrorCode.DISCONNECTED, message: 'The wallet is not available' },
      });
    }
  };

  win.addEventListener('message', onWindowMessage);
  const timer =
    heartbeatMs > 0
      ? setInterval(() => {
          if (port && pending.size > 0) {
            try {
              port.postMessage({ id: 'ping', method: 'ping' });
            } catch {
              port = null;
            }
          }
        }, heartbeatMs)
      : null;
  // The page script may have said hello before this script ran: ask it to repeat.
  win.postMessage({ target: INPAGE_TARGET, type: CONTENT_READY }, origin);

  return () => {
    sticky = false;
    win.removeEventListener('message', onWindowMessage);
    if (timer) clearInterval(timer);
    port?.disconnect();
    port = null;
  };
}
