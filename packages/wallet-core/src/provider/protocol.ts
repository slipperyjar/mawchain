/**
 * Wire protocol of the `window.degen` provider (02 §5).
 *
 * page (inpage script) ⇄ content script: `window.postMessage` messages tagged with a `target` and the
 * per-page `channel` nonce; every listener also checks `event.source === window`.
 * content script ⇄ background: one `chrome.runtime` Port per page; the background takes the origin
 * from the port's sender, never from the message.
 * dApp ⇄ web wallet popup (`wallet.{DOMAIN}/connect?origin=…`): the same request/response shapes over
 * `postMessage` with exact `targetOrigin` and `event.origin` checks on both sides.
 */
import { PROVIDER_ERROR_CODES, type DegenProvider } from '@degen/types';

/** Error codes of provider calls (02 §5, `@degen/types`). */
export const ProviderErrorCode = PROVIDER_ERROR_CODES;

export type ProviderErrorCodeValue = (typeof ProviderErrorCode)[keyof typeof ProviderErrorCode];

export class ProviderRpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'ProviderRpcError';
    this.code = code;
  }

  toJSON(): ProviderErrorJson {
    return { code: this.code, message: this.message };
  }
}

export interface ProviderErrorJson {
  code: number;
  message: string;
}

export function toErrorJson(e: unknown): ProviderErrorJson {
  if (e instanceof ProviderRpcError) return e.toJSON();
  const code = (e as { code?: unknown })?.code;
  const message = e instanceof Error ? e.message : String(e);
  return { code: typeof code === 'number' ? code : ProviderErrorCode.INTERNAL, message };
}

export function fromErrorJson(e: ProviderErrorJson): ProviderRpcError {
  return new ProviderRpcError(
    Number(e.code) || ProviderErrorCode.INTERNAL,
    String(e.message ?? 'Request failed'),
  );
}

export const PROVIDER_METHODS = [
  'connect',
  'disconnect',
  'getAccount',
  'signAndBroadcast',
  'signDirect',
  'signArbitrary',
] as const;
export type ProviderMethod = (typeof PROVIDER_METHODS)[number];

export const PROVIDER_EVENTS = ['accountChanged', 'disconnect', 'chainChanged'] as const;
export type ProviderEvent = (typeof PROVIDER_EVENTS)[number];

export function isProviderMethod(m: unknown): m is ProviderMethod {
  return typeof m === 'string' && (PROVIDER_METHODS as readonly string[]).includes(m);
}

export type ProviderAccount = Awaited<ReturnType<DegenProvider['connect']>>;

/** Tags of the page ⇄ content script messages. */
export const INPAGE_TARGET = 'degen-wallet:inpage';
export const CONTENT_TARGET = 'degen-wallet:content';
/** Sent by the content script when it starts, so the page repeats its hello. */
export const CONTENT_READY = 'degen-wallet:content-ready';
/** Name of the content script ⇄ background Port. */
export const PROVIDER_PORT = 'degen-wallet:provider';

export interface PageRequest {
  target: typeof CONTENT_TARGET;
  channel: string;
  id: string;
  method: string;
  params?: unknown;
}

export type PageResponse =
  | { target: typeof INPAGE_TARGET; channel: string; id: string; result: unknown }
  | { target: typeof INPAGE_TARGET; channel: string; id: string; error: ProviderErrorJson }
  | { target: typeof INPAGE_TARGET; channel: string; event: ProviderEvent; payload: unknown };

/** content script → background */
export interface PortRequest {
  id: string;
  method: string;
  params?: unknown;
}

/** background → content script */
export type PortMessage =
  | { id: string; result: unknown }
  | { id: string; error: ProviderErrorJson }
  | { event: ProviderEvent; payload: unknown };

/** Web wallet popup provider (P08 §4): the protocol is defined next to its dApp side in the SDK. */
export {
  WEB_WALLET_PROTOCOL,
  WEB_WALLET_PROTOCOL_VERSION,
  isWebWalletMessage,
  type WebWalletMessage,
} from '@degen/sdk/wallet';

export function randomId(bytes = 12): string {
  const b = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
