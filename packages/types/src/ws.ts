// Verbatim copy of docs/knowledge/02-interfaces.md §4. Do not edit here: change 02 first,
// add a §13 changelog entry, bump the minor version of @degen/types and list the affected blocks.
// test/verbatim.test.ts fails if this file and 02 drift apart.

import type {
  Activity, Address, BlockSummary, Candle, NetworkStatus, NftActivity, Pool,
  Timeframe, TokenAddress, TokenStats, TokenWithStats, Trade, UnixMs,
} from './api';

export type PulseColumn = 'new' | 'stretch' | 'migrated';

export type WsChannel =
  | 'status' | 'blocks' | 'tokens:new'
  | `token:${TokenAddress}` | `trades:${TokenAddress}` | `candles:${TokenAddress}:${Timeframe}`
  | `pulse:${PulseColumn}`
  | `wallet:${Address}` | `trades:wallet:${Address}`
  | `pool:${number}` | `nft:${string}` | `tx:${string}`;

export interface PulseUpdate { op: 'upsert' | 'remove'; item: TokenWithStats }
export interface TxIncluded { hash: string; height: number; code: number }

/** Payload (`data`) type of a channel. */
export type WsData<C extends string> =
  C extends 'status' ? NetworkStatus :
  C extends 'blocks' ? BlockSummary :
  C extends 'tokens:new' ? TokenWithStats :
  C extends `token:${string}` ? TokenStats :
  C extends `trades:${string}` ? Trade :              // trades:{ta} and trades:wallet:{addr}
  C extends `candles:${string}` ? Candle :
  C extends `pulse:${string}` ? PulseUpdate :
  C extends `wallet:${string}` ? Activity :
  C extends `pool:${string}` ? Pool :
  C extends `nft:${string}` ? NftActivity :
  C extends `tx:${string}` ? TxIncluded :
  never;

export type WsClientMessage =
  | { op: 'sub'; ch: WsChannel }
  | { op: 'unsub'; ch: WsChannel }
  | { op: 'ping' };

export interface WsDataMessage<C extends WsChannel = WsChannel> { ch: C; seq: number; ts: UnixMs; data: WsData<C> }

export type WsServerMessage =
  | WsDataMessage
  | { op: 'pong' }
  | { op: 'error'; code: string; message: string };   // code: 'TOO_MANY_SUBS' | …

export const WS_LIMITS = {
  maxSubscriptions: 200,       // per connection
  serverPingMs: 20_000,        // server → client ping interval
  idleCloseMs: 45_000,         // connection closed after this much silence
  reconnectMaxBackoffMs: 10_000, // SDK exponential backoff cap
} as const;
