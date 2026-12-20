/**
 * Token page metrics (P12 §2): buy/sell splits of volume and makers per window. Money stays in Dec
 * strings scaled to BigInt (no float); the sell side is total − buy, never below zero.
 */
import { baseToDec, fromScaled, toScaled } from '@degen/sdk/amount';
import type { TokenStats, TokenWithStats, Window } from '@degen/types';

const SCALE = 18;

export interface Split<T> {
  buy: T;
  sell: T;
}

/** Buy and sell volume of a window, or null when the indexer has not sent the split yet. */
export function volumeSplit(s: TokenStats, w: Window): Split<string> | null {
  const buyDec = s.volumeBuyQuote?.[w];
  if (buyDec === undefined) return null;
  const total = toScaled(s.volumeQuote[w], SCALE);
  const buy = toScaled(buyDec, SCALE);
  const clamped = buy > total ? total : buy < 0n ? 0n : buy;
  return { buy: fromScaled(clamped, SCALE), sell: fromScaled(total - clamped, SCALE) };
}

/** Distinct buyers and sellers of a window (one address can be both), or null without data. */
export function makersSplit(s: TokenStats, w: Window): Split<number> | null {
  const buy = s.buyers?.[w];
  const sell = s.sellers?.[w];
  if (buy === undefined || sell === undefined) return null;
  return { buy, sell };
}

/**
 * Whole-token supply behind the mcap figure (mcap ÷ price), so the chart's mcap scale matches the
 * header even after burns. Falls back to the total supply before the first price.
 */
export function impliedSupply(
  t: Pick<TokenWithStats, 'totalSupply' | 'decimals'> & {
    stats: Pick<TokenStats, 'priceQuote' | 'mcapQuote'>;
  },
): string {
  const price = toScaled(t.stats.priceQuote, SCALE);
  const mcap = toScaled(t.stats.mcapQuote, SCALE);
  if (price > 0n && mcap > 0n) return fromScaled((mcap * 10n ** BigInt(SCALE)) / price, SCALE);
  return baseToDec(t.totalSupply, t.decimals);
}
