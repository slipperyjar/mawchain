/**
 * WS channels of 02 §4: validation of client subscriptions (API hub) and helpers to build channel
 * names (indexer, stats worker). Addresses are checked by kind: `wallet:` needs an account
 * address, `token:`/`trades:`/`candles:` a Token Address, `nft:` a Collection Address (32 bytes).
 */
import type { PulseColumn, Timeframe, WsChannel } from '@degen/types';
import { addressKind } from '@degen/sdk/address';
import { ALL_TIMEFRAMES } from './calc.ts';

const TFS = new Set<string>(ALL_TIMEFRAMES);
const PULSE = new Set<string>(['new', 'stretch', 'migrated']);

export const ch = {
  status: 'status' as const,
  blocks: 'blocks' as const,
  tokensNew: 'tokens:new' as const,
  token: (ta: string) => `token:${ta}` as WsChannel,
  trades: (ta: string) => `trades:${ta}` as WsChannel,
  candles: (subject: string, tf: Timeframe) => `candles:${subject}:${tf}` as WsChannel,
  pulse: (col: PulseColumn) => `pulse:${col}` as WsChannel,
  wallet: (addr: string) => `wallet:${addr}` as WsChannel,
  walletTrades: (addr: string) => `trades:wallet:${addr}` as WsChannel,
  pool: (id: number) => `pool:${id}` as WsChannel,
  nft: (collection: string) => `nft:${collection}` as WsChannel,
  tx: (hash: string) => `tx:${hash.toUpperCase()}` as WsChannel,
};

/** Returns the canonical channel (tx hashes upper-cased) or null when the channel is not valid. */
export function parseChannel(raw: unknown): WsChannel | null {
  if (typeof raw !== 'string' || raw.length > 160) return null;
  if (raw === 'status' || raw === 'blocks' || raw === 'tokens:new') return raw;
  const i = raw.indexOf(':');
  if (i < 0) return null;
  const kind = raw.slice(0, i);
  const rest = raw.slice(i + 1);
  switch (kind) {
    case 'token':
      return addressKind(rest) === 'ta' ? (raw as WsChannel) : null;
    case 'trades':
      if (rest.startsWith('wallet:'))
        return addressKind(rest.slice(7)) === 'account' ? (raw as WsChannel) : null;
      return addressKind(rest) === 'ta' ? (raw as WsChannel) : null;
    case 'candles': {
      const j = rest.lastIndexOf(':');
      if (j < 0) return null;
      const subject = rest.slice(0, j);
      const tf = rest.slice(j + 1);
      return addressKind(subject) === 'ta' && TFS.has(tf) ? (raw as WsChannel) : null;
    }
    case 'pulse':
      return PULSE.has(rest) ? (raw as WsChannel) : null;
    case 'wallet':
      return addressKind(rest) === 'account' ? (raw as WsChannel) : null;
    case 'pool':
      return /^[1-9]\d{0,15}$/.test(rest) ? (raw as WsChannel) : null;
    case 'nft':
      return addressKind(rest) === 'ta' ? (raw as WsChannel) : null;
    case 'tx':
      return /^[0-9A-Fa-f]{64}$/.test(rest) ? (`tx:${rest.toUpperCase()}` as WsChannel) : null;
    default:
      return null;
  }
}
