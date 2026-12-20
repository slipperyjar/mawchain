/**
 * The Indexer API's internal endpoints (02 §12.1), reached with `INTERNAL_TOKEN`:
 * `GET /v1/internal/address/:addr/meta` (X link, first funder, cluster size) and
 * `GET /v1/internal/quests/check` (on-chain quest checks). The browser never sees these answers raw:
 * the functions decide.
 */
import { request, type FetchLike } from '@degen/sdk/core';
import { HttpError } from './http.ts';

export interface AddressMeta {
  firstSeen: number | null;
  firstFunder: string | null;
  txCount: number;
  volumeQuote: string;
  xLinked: boolean;
  x: { id: string; handle: string; createdAt: number | null; followers: number | null } | null;
  /** How many addresses this address funded first. */
  fundedCount: number;
}

export interface QuestCheck {
  done: boolean;
  progress: number;
  target: number;
  evidence: string[];
}

export interface Indexer {
  meta(address: string): Promise<AddressMeta>;
  check(address: string, quest: string, params: Record<string, unknown>): Promise<QuestCheck>;
}

/** Indexer quest types that accept `since` (02 §12.1): all but `stake` and `validator_active`. */
export const SINCE_TYPES: ReadonlySet<string> = new Set([
  'swap_volume',
  'swap_count',
  'curve_buy_count',
  'launch_token',
  'token_graduated',
  'add_liquidity',
  'bridge_in',
  'bridge_out',
  'nft_mint',
  'nft_trade',
  'name_register',
  'use_app',
]);

/** Indexer quest types that accept `minTrade` (anti-wash size floor). */
export const MIN_TRADE_TYPES: ReadonlySet<string> = new Set([
  'swap_volume',
  'swap_count',
  'curve_buy_count',
]);

export const INDEXER_TYPES: ReadonlySet<string> = new Set([
  ...SINCE_TYPES,
  'stake',
  'validator_active',
]);

export function createIndexer(opts: {
  baseUrl: string;
  token: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}): Indexer {
  const http = {
    fetch: opts.fetch,
    timeoutMs: opts.timeoutMs ?? 6000,
    retries: 1,
    headers: { authorization: `Bearer ${opts.token}` },
  };
  const fail = (status: number, what: string) =>
    new HttpError(
      502,
      'INTERNAL',
      `The indexer answered HTTP ${status} to ${what}. Try again in a minute.`,
    );

  return {
    async meta(address) {
      const res = await request(
        opts.baseUrl,
        `/v1/internal/address/${encodeURIComponent(address)}/meta`,
        {},
        http,
      );
      if (res.status !== 200) throw fail(res.status, 'the address lookup');
      return res.body as AddressMeta;
    },
    async check(address, quest, params) {
      const res = await request(
        opts.baseUrl,
        '/v1/internal/quests/check',
        { query: { address, quest, params: JSON.stringify(params) } },
        http,
      );
      if (res.status !== 200) throw fail(res.status, `the ${quest} check`);
      return res.body as QuestCheck;
    },
  };
}
