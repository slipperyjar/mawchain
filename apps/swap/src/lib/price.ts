/** Exact decimal ratios for display (02 §1.2): integer math only, truncated toward zero. */
import { fromScaled, toScaled } from '@degen/ui';

const SCALE = 18;

/**
 * (num / 10^numDecimals) / (den / 10^denDecimals) as a decimal string with up to 18 fraction
 * digits; "0" when the denominator is zero.
 */
export function ratioDec(
  num: bigint,
  numDecimals: number,
  den: bigint,
  denDecimals: number,
): string {
  if (den <= 0n || num < 0n) return '0';
  const n = num * 10n ** BigInt(denDecimals + SCALE);
  const d = den * 10n ** BigInt(numDecimals);
  return fromScaled(n / d, SCALE);
}

/** Pool spot price of side 0 in side 1 units (how many token1 one whole token0 costs). */
export function spotPrice0In1(
  reserve0: string,
  decimals0: number,
  reserve1: string,
  decimals1: number,
): string {
  return ratioDec(BigInt(reserve1), decimals1, BigInt(reserve0), decimals0);
}

const SCALE_UNIT = 10n ** BigInt(SCALE);

/**
 * How far the pool price of side 0 (in side 1) is from the market ratio price0 / price1, in bps
 * of the market price (floor). Prices are DEGEN per whole token (the indexer's `priceQuote`, 1 for
 * DEGEN itself). Null when a price is missing or zero.
 */
export function marketDivergenceBps(
  pool: { reserve0: string; reserve1: string },
  decimals0: number,
  decimals1: number,
  price0: string | null,
  price1: string | null,
): number | null {
  if (!price0 || !price1) return null;
  const p0 = toScaled(price0, SCALE);
  const p1 = toScaled(price1, SCALE);
  const r0 = BigInt(pool.reserve0 || '0');
  if (p0 <= 0n || p1 <= 0n || r0 <= 0n) return null;
  const poolRatio = toScaled(
    spotPrice0In1(pool.reserve0, decimals0, pool.reserve1, decimals1),
    SCALE,
  );
  const market = (p0 * SCALE_UNIT) / p1;
  if (market === 0n) return null;
  const diff = poolRatio > market ? poolRatio - market : market - poolRatio;
  return Number((diff * 10_000n) / market);
}
