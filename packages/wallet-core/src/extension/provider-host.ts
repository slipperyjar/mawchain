/**
 * Background side of `window.degen`: one Port per page (content script). The origin comes from the
 * port's sender, never from the message. Events reach only the ports of connected origins.
 */
import { canonicalOrigin } from '../permissions.ts';
import {
  ProviderErrorCode,
  ProviderRpcError,
  toErrorJson,
  type PortMessage,
  type ProviderEvent,
} from '../provider/protocol.ts';
import type { PortLike, PortSender } from './ports.ts';

export interface ProviderEngine {
  handleProviderRequest(origin: string, method: string, params: unknown): Promise<unknown>;
}

/** Origin of a content-script port: top frame of an http(s) page only. */
export function originOfSender(sender: PortSender | undefined): string | null {
  if (!sender || sender.frameId !== 0) return null;
  const raw = sender.origin ?? (sender.url ? safeOrigin(sender.url) : null);
  if (!raw) return null;
  try {
    const o = canonicalOrigin(raw);
    return o.startsWith('https://') || o.startsWith('http://') ? o : null;
  } catch {
    return null;
  }
}

function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

const MAX_ID = 64;
const MAX_INFLIGHT_PER_PORT = 32;

export class ProviderHost {
  private readonly ports = new Map<string, Set<PortLike>>();

  constructor(private readonly engine: ProviderEngine) {}

  /** Wires a provider port. Returns false (and closes it) when the sender is not acceptable. */
  attach(port: PortLike): boolean {
    const origin = originOfSender(port.sender);
    if (!origin) {
      port.disconnect();
      return false;
    }
    const set = this.ports.get(origin) ?? new Set<PortLike>();
    set.add(port);
    this.ports.set(origin, set);
    let inflight = 0;
    const post = (m: PortMessage) => {
      try {
        port.postMessage(m);
      } catch {
        // The page went away.
      }
    };
    const onMessage = (raw: unknown) => {
      const m = raw as { id?: unknown; method?: unknown; params?: unknown } | null;
      if (!m || typeof m !== 'object' || typeof m.id !== 'string' || m.id.length > MAX_ID) return;
      if (m.method === 'ping') return;
      if (inflight >= MAX_INFLIGHT_PER_PORT) {
        post({
          id: m.id,
          error: new ProviderRpcError(
            ProviderErrorCode.INTERNAL,
            'Too many pending requests',
          ).toJSON(),
        });
        return;
      }
      inflight += 1;
      const id = m.id;
      this.engine
        .handleProviderRequest(origin, String(m.method), m.params)
        .then(
          (result) => post({ id, result: result ?? null }),
          (e: unknown) => post({ id, error: toErrorJson(e) }),
        )
        .finally(() => {
          inflight -= 1;
        });
    };
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      port.onMessage.removeListener(onMessage);
      const s = this.ports.get(origin);
      s?.delete(port);
      if (s && s.size === 0) this.ports.delete(origin);
    });
    return true;
  }

  /** Delivers an engine event to every open page of the given (connected) origins. */
  emit(event: ProviderEvent, payload: unknown, origins: readonly string[]): void {
    for (const origin of origins) {
      for (const port of this.ports.get(origin) ?? []) {
        try {
          port.postMessage({ event, payload } satisfies PortMessage);
        } catch {
          // Closed port: removed on its disconnect event.
        }
      }
    }
  }

  /** Origins with an open page (diagnostics and tests). */
  openOrigins(): string[] {
    return [...this.ports.keys()];
  }
}
