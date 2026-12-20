/**
 * Live numbers of the hero strip and the Arsenal (P16 §1): coins deployed in 24 h, AMM volume 24 h,
 * NFT sales 24 h. Computed on the client from the public list endpoints (02 §3) — there is no
 * aggregate endpoint, so lists are paged until the 24 h window ends, with a hard page cap.
 * Dec values are summed as scaled BigInt, never float (00 §9).
 */
import { fromScaled, toScaled, type DegenApi } from '@degen/sdk/core';
import type { NftCollection, Pool, TokenWithStats } from '@degen/types';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const PAGE_LIMIT = 200;
export const MAX_PAGES = 5;
const SCALE = 18;

export interface Counted {
  value: number;
  /** true when the page cap stopped the count: render as "1,000+". */
  capped: boolean;
}

export interface Summed {
  /** decimal string in whole DEGEN */
  value: string;
  capped: boolean;
}

/** Tokens created after `since` (lists come newest first). */
export async function countNewTokens(
  api: Pick<DegenApi, 'tokens'>,
  now: number,
  signal?: AbortSignal,
): Promise<Counted> {
  const since = now - DAY_MS;
  let cursor: string | null = null;
  let count = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res: { items: TokenWithStats[]; next: string | null } = await api.tokens(
      { sort: 'new', status: 'all', limit: PAGE_LIMIT, cursor: cursor ?? undefined },
      signal,
    );
    for (const t of res.items) {
      if (t.createdAt < since) return { value: count, capped: false };
      count++;
    }
    if (!res.next) return { value: count, capped: false };
    cursor = res.next;
  }
  return { value: count, capped: true };
}

/** Sum of a Dec field over a list sorted by that field (desc): stops at the first zero. */
async function sumSorted<T>(
  load: (cursor: string | undefined) => Promise<{ items: T[]; next: string | null }>,
  pick: (item: T) => string,
): Promise<Summed> {
  let cursor: string | undefined;
  let sum = 0n;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await load(cursor);
    for (const item of res.items) {
      const v = toScaled(pick(item) || '0', SCALE);
      if (v <= 0n) return { value: fromScaled(sum, SCALE), capped: false };
      sum += v;
    }
    if (!res.next) return { value: fromScaled(sum, SCALE), capped: false };
    cursor = res.next;
  }
  return { value: fromScaled(sum, SCALE), capped: true };
}

/** AMM volume in the last 24 h, whole DEGEN. */
export function sumPoolVolume(api: Pick<DegenApi, 'pools'>, signal?: AbortSignal): Promise<Summed> {
  return sumSorted<Pool>(
    (cursor) => api.pools({ sort: 'volume24h', cursor, limit: PAGE_LIMIT }, signal),
    (p) => p.stats.volumeQuote24h,
  );
}

/** NFT sales count in the last 24 h. */
export async function countNftSales(
  api: Pick<DegenApi, 'nftCollections'>,
  signal?: AbortSignal,
): Promise<Counted> {
  let cursor: string | undefined;
  let count = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res: { items: NftCollection[]; next: string | null } = await api.nftCollections(
      { sort: 'volume24h', cursor, limit: PAGE_LIMIT },
      signal,
    );
    for (const c of res.items) {
      if (c.stats.volume24h === '0' && c.stats.sales24h === 0)
        return { value: count, capped: false };
      count += c.stats.sales24h;
    }
    if (!res.next) return { value: count, capped: false };
    cursor = res.next;
  }
  return { value: count, capped: true };
}
