/**
 * Analytics math (P15 §2) in integer base units: the listing price histogram and the scale of the
 * floor and volume charts. Numbers become floats only as pixel positions, never as amounts.
 */

export interface Bin {
  /** inclusive lower bound, base units */
  lo: bigint;
  /** exclusive upper bound (inclusive for the last bin) */
  hi: bigint;
  count: number;
}

/**
 * Equal-width bins between the cheapest and the dearest listing. One distinct price makes one bin;
 * the bin width rounds up so the dearest listing always lands in the last bin.
 */
export function priceHistogram(prices: readonly bigint[], bins = 12): Bin[] {
  if (prices.length === 0) return [];
  let min = prices[0] as bigint;
  let max = min;
  for (const p of prices) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  if (min === max) return [{ lo: min, hi: max, count: prices.length }];
  const n = BigInt(Math.max(1, Math.floor(bins)));
  const span = max - min;
  const width = (span + n - 1n) / n || 1n;
  const count = Number((span + width) / width > n ? n : (span + width) / width);
  const out: Bin[] = Array.from({ length: count }, (_, i) => ({
    lo: min + width * BigInt(i),
    hi: i === count - 1 ? max : min + width * BigInt(i + 1),
    count: 0,
  }));
  for (const p of prices) {
    const i = Number((p - min) / width);
    const b = out[Math.min(i, out.length - 1)] as Bin;
    b.count++;
  }
  return out;
}

/** A "nice" upper bound for an axis: 1, 2 or 5 × 10^k at or above `v` (v > 0). */
export function niceCeil(v: bigint): bigint {
  if (v <= 0n) return 1n;
  let p = 1n;
  while (p * 10n <= v) p *= 10n;
  for (const m of [1n, 2n, 5n, 10n]) if (m * p >= v) return m * p;
  return 10n * p;
}

/** Pixel position of `v` in `[0, max]` mapped to `[0, px]` (display only). */
export function scale(v: bigint, max: bigint, px: number): number {
  if (max <= 0n) return 0;
  // 6 digits of precision are plenty for a few hundred pixels
  return (Number((v * 1_000_000n) / max) / 1_000_000) * px;
}
