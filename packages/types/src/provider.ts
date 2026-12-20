// Verbatim copy of docs/knowledge/02-interfaces.md §5. Do not edit here: change 02 first,
// add a §13 changelog entry, bump the minor version of @degen/types and list the affected blocks.
// test/verbatim.test.ts fails if this file and 02 drift apart.

import type { Address, Amount, Denom } from './api';

export interface EncodeObjectJson { typeUrl: string; value: Record<string, unknown> } // proto3 JSON (camelCase)

export interface DegenProvider {
  readonly isDegen: true;
  readonly version: string;
  connect(opts?: { chainId?: string }): Promise<{ address: Address; pubKey: string; name: string | null }>; // pubKey: base64 compressed secp256k1
  disconnect(): Promise<void>;
  getAccount(): Promise<{ address: Address; pubKey: string; name: string | null } | null>;
  signAndBroadcast(req: { msgs: EncodeObjectJson[]; memo?: string; fee?: 'auto' | { amount: Array<{denom: Denom; amount: Amount}>; gas: string } }):
    Promise<{ txHash: string; code: number; height: number | null; rawLog: string | null }>;
  signDirect(req: { signDocBase64: string }): Promise<{ signatureBase64: string; signedBase64: string }>;
  signArbitrary(req: { data: string }): Promise<{ signatureBase64: string; pubKey: string }>; // ADR-036
  on(event: 'accountChanged' | 'disconnect' | 'chainChanged', cb: (payload: unknown) => void): () => void;
}

/** `error.code` of a rejected provider call (P08). */
export const PROVIDER_ERROR_CODES = {
  USER_REJECTED: 4001,      // the user rejected the request
  REQUEST_EXPIRED: 4002,    // nobody answered within 5 minutes
  UNAUTHORIZED: 4100,       // the origin is not connected (no `connect` approval)
  UNSUPPORTED_METHOD: 4200,
  DISCONNECTED: 4900,       // the wallet is not set up, or the web wallet popup was closed
  CHAIN_MISMATCH: 4901,     // `connect({ chainId })` or a sign doc names another chain
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,         // network failure and anything else
} as const;
export type ProviderErrorCode = (typeof PROVIDER_ERROR_CODES)[keyof typeof PROVIDER_ERROR_CODES];
/** Shape of a rejected provider call: an `Error` with a numeric `code`. */
export interface ProviderRpcErrorLike { code: number; message: string }
/** Event payloads: `accountChanged` → the new account, `disconnect` → null, `chainChanged` → `{ chainId }`. */
export type ProviderEventPayload = { address: Address; pubKey: string; name: string | null } | { chainId: string } | null;
