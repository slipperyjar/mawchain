/**
 * The creator's other tokens (P13 §3 "Dev" tab): what became of each — graduated, dead or still
 * live — and the highest mcap it reached. All from indexer data (`GET /wallets/:addr/created`).
 */
import { baseToDec, mulDec } from '@degen/sdk/amount';
import type { TokenWithStats } from '@degen/types';

export type DevOutcome = 'graduated' | 'dead' | 'live';

/** A curve token older than this with no trade in the last 24 h counts as dead. */
export const DEAD_AFTER_MS = 24 * 3_600_000;

export function devOutcome(t: TokenWithStats, now: number): DevOutcome {
  if (t.status !== 'curve') return 'graduated';
  const tx = t.stats.txns.h24;
  if (now - t.createdAt > DEAD_AFTER_MS && tx.buys + tx.sells === 0) return 'dead';
  return 'live';
}

/** Highest mcap reached, DEGEN: all-time-high price × total supply in whole tokens. */
export function maxMcap(t: TokenWithStats): string {
  return mulDec(t.stats.athPriceQuote, baseToDec(t.totalSupply, t.decimals));
}

export interface DevSummary {
  total: number;
  graduated: number;
  dead: number;
  live: number;
}

/** Counts of the creator's tokens other than `exceptTa` (the one on screen). */
export function devSummary(
  tokens: readonly TokenWithStats[],
  now: number,
  exceptTa?: string | null,
): DevSummary {
  const out: DevSummary = { total: 0, graduated: 0, dead: 0, live: 0 };
  for (const t of tokens) {
    if (exceptTa && t.ta === exceptTa) continue;
    out.total++;
    out[devOutcome(t, now)]++;
  }
  return out;
}
