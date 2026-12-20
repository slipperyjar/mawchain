/** Small, dependency-free statistics for the load reports (integers and milliseconds only). */

/** Nearest-rank percentile of an ascending list. */
function rankOf(sorted: Float64Array, p: number): number | null {
  if (sorted.length === 0) return null;
  if (!(p >= 0 && p <= 100)) throw new RangeError(`percentile ${p} is not in 0..100`);
  return sorted[Math.max(1, Math.ceil((p / 100) * sorted.length)) - 1] ?? null;
}

/** Nearest-rank percentile (p in 0..100) of a list of numbers; null for an empty list. */
export function percentile(values: readonly number[], p: number): number | null {
  return rankOf(Float64Array.from(values).sort(), p);
}

export interface Summary {
  n: number;
  min: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}

/** One sort for all figures; no spread, so millions of samples do not overflow the stack. */
export function summarize(values: readonly number[]): Summary {
  const sorted = Float64Array.from(values).sort();
  return {
    n: sorted.length,
    min: rankOf(sorted, 0),
    p50: rankOf(sorted, 50),
    p95: rankOf(sorted, 95),
    p99: rankOf(sorted, 99),
    max: rankOf(sorted, 100),
  };
}

/** Counts by key, e.g. rejection reasons. */
export class Counter {
  private readonly m = new Map<string, number>();
  add(key: string, n = 1): void {
    this.m.set(key, (this.m.get(key) ?? 0) + n);
  }
  get(key: string): number {
    return this.m.get(key) ?? 0;
  }
  total(): number {
    let t = 0;
    for (const v of this.m.values()) t += v;
    return t;
  }
  toJSON(): Record<string, number> {
    return Object.fromEntries([...this.m.entries()].sort((a, b) => b[1] - a[1]));
  }
}

/** `xs[i]`, throwing instead of returning undefined (indices here are always in range). */
export function nth<T>(xs: readonly T[], i: number): T {
  const v = xs[i];
  if (v === undefined) throw new RangeError(`index ${i} out of range (length ${xs.length})`);
  return v;
}

/** Picks a key of a weight table with a uniform number in [0, 1). */
export function pickWeighted<K extends string>(weights: Readonly<Record<K, number>>, u: number): K {
  const entries = Object.entries(weights) as Array<[K, number]>;
  const total = entries.reduce((a, [, w]) => a + w, 0);
  if (total <= 0) throw new Error('weights must sum to more than zero');
  let x = u * total;
  for (const [k, w] of entries) {
    if (x < w) return k;
    x -= w;
  }
  return nth(entries, entries.length - 1)[0];
}

/** Parses `buy:40,sell:20,swap:25,send:15` into a weight table over the allowed keys. */
export function parseMix<K extends string>(text: string, keys: readonly K[]): Record<K, number> {
  const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (const part of text.split(',')) {
    const [k, v] = part.split(':');
    if (!k || v === undefined || !(keys as readonly string[]).includes(k))
      throw new Error(`bad mix entry "${part}": use ${keys.map((x) => `${x}:N`).join(',')}`);
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw new Error(`bad weight "${v}" for ${k}`);
    out[k as K] = n;
  }
  return out;
}

/**
 * Pacing of a constant-rate generator: how many operations should have started after
 * `elapsedMs`, minus the ones already started.
 */
export function due(ratePerSec: number, elapsedMs: number, started: number): number {
  return Math.max(0, Math.floor((ratePerSec * elapsedMs) / 1000) - started);
}
