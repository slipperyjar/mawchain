/**
 * Table filters (P12 §1): ranges on liquidity, mcap, age, txns, volume and makers, a status, "has
 * socials" and a creator-holding cap. Filters live in the URL (shareable) and as named presets in
 * localStorage. Amount ranges are Dec strings in whole DEGEN (02 §1.2); counts and age are integers.
 * Everything here is pure and compares with `compareDec` (no float on values).
 */
import { compareDec } from '@degen/sdk/amount';
import type { TokenWithStats, Window } from '@degen/types';

export interface Range {
  min: string | null;
  max: string | null;
}

export type StatusFilter = 'all' | 'curve' | 'pool';

export interface Filters {
  liquidity: Range;
  mcap: Range;
  /** minutes since creation */
  age: Range;
  txns: Range;
  volume: Range;
  makers: Range;
  status: StatusFilter;
  socials: boolean;
  /** hide tokens whose creator holds more than this percent */
  maxCreatorPct: string | null;
}

export type RangeKey = 'liquidity' | 'mcap' | 'age' | 'txns' | 'volume' | 'makers';

export const RANGE_KEYS: readonly RangeKey[] = [
  'liquidity',
  'mcap',
  'age',
  'txns',
  'volume',
  'makers',
];

/** Dec ranges (DEGEN) vs integer ranges (counts, minutes). */
export const RANGE_KIND: Record<RangeKey, 'dec' | 'int'> = {
  liquidity: 'dec',
  mcap: 'dec',
  age: 'int',
  txns: 'int',
  volume: 'dec',
  makers: 'int',
};

/** URL parameter prefixes: `minLiq`/`maxLiq`, … Short, stable, part of shared links. */
const PARAM: Record<RangeKey, string> = {
  liquidity: 'Liq',
  mcap: 'Mcap',
  age: 'Age',
  txns: 'Txns',
  volume: 'Vol',
  makers: 'Makers',
};

export const EMPTY_FILTERS: Filters = {
  liquidity: { min: null, max: null },
  mcap: { min: null, max: null },
  age: { min: null, max: null },
  txns: { min: null, max: null },
  volume: { min: null, max: null },
  makers: { min: null, max: null },
  status: 'all',
  socials: false,
  maxCreatorPct: null,
};

const DEC_RE = /^\d{1,30}(\.\d{1,18})?$/;
const INT_RE = /^\d{1,12}$/;

/** Normalises user input for a range bound: trims, drops a trailing dot, rejects junk. */
export function cleanBound(raw: string | null | undefined, kind: 'dec' | 'int'): string | null {
  if (raw === null || raw === undefined) return null;
  let v = raw.trim().replace(/,/g, '');
  if (v.endsWith('.')) v = v.slice(0, -1);
  if (v === '') return null;
  if (kind === 'int') return INT_RE.test(v) ? String(Number.parseInt(v, 10)) : null;
  if (!DEC_RE.test(v)) return null;
  const [int = '0', frac = ''] = v.split('.');
  const i = int.replace(/^0+(?=\d)/, '');
  const f = frac.replace(/0+$/, '');
  return f ? `${i}.${f}` : i;
}

export function cleanFilters(f: Filters): Filters {
  const out: Filters = { ...EMPTY_FILTERS, status: f.status, socials: f.socials };
  for (const k of RANGE_KEYS) {
    let min = cleanBound(f[k].min, RANGE_KIND[k]);
    let max = cleanBound(f[k].max, RANGE_KIND[k]);
    if (min !== null && max !== null && compareDec(min, max) > 0) [min, max] = [max, min];
    out[k] = { min, max };
  }
  const pct = cleanBound(f.maxCreatorPct, 'dec');
  out.maxCreatorPct = pct !== null && compareDec(pct, '100') <= 0 ? pct : null;
  if (!['all', 'curve', 'pool'].includes(out.status)) out.status = 'all';
  return out;
}

export function activeFilterCount(f: Filters): number {
  let n = 0;
  for (const k of RANGE_KEYS) if (f[k].min !== null || f[k].max !== null) n += 1;
  if (f.status !== 'all') n += 1;
  if (f.socials) n += 1;
  if (f.maxCreatorPct !== null) n += 1;
  return n;
}

export function isEmptyFilters(f: Filters): boolean {
  return activeFilterCount(f) === 0;
}

/** Filters → URL search params (only set values; stable key order for shareable links). */
export function filtersToParams(f: Filters): Record<string, string> {
  const c = cleanFilters(f);
  const out: Record<string, string> = {};
  for (const k of RANGE_KEYS) {
    const { min, max } = c[k];
    if (min !== null) out[`min${PARAM[k]}`] = min;
    if (max !== null) out[`max${PARAM[k]}`] = max;
  }
  if (c.status !== 'all') out.status = c.status;
  if (c.socials) out.socials = '1';
  if (c.maxCreatorPct !== null) out.maxCreator = c.maxCreatorPct;
  return out;
}

/** URL search params → Filters; unknown or malformed values are dropped, never thrown. */
export function filtersFromParams(p: Record<string, unknown>): Filters {
  const str = (k: string): string | null => {
    const v = p[k];
    if (typeof v === 'string') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return null;
  };
  const f: Filters = structuredClone(EMPTY_FILTERS);
  for (const k of RANGE_KEYS) {
    f[k] = { min: str(`min${PARAM[k]}`), max: str(`max${PARAM[k]}`) };
  }
  const status = str('status');
  f.status = status === 'curve' || status === 'pool' ? status : 'all';
  f.socials = str('socials') === '1' || p.socials === true;
  f.maxCreatorPct = str('maxCreator');
  return cleanFilters(f);
}

/** Every URL key the filters own (to strip them when clearing). */
export const FILTER_PARAM_KEYS: readonly string[] = [
  ...RANGE_KEYS.flatMap((k) => [`min${PARAM[k]}`, `max${PARAM[k]}`]),
  'status',
  'socials',
  'maxCreator',
];

function inRange(value: string, r: Range): boolean {
  if (r.min !== null && compareDec(value, r.min) < 0) return false;
  if (r.max !== null && compareDec(value, r.max) > 0) return false;
  return true;
}

export function ageMinutes(createdAt: number, now: number): number {
  return Math.max(0, Math.floor((now - createdAt) / 60_000));
}

export function hasSocials(t: Pick<TokenWithStats, 'socials'>): boolean {
  return Object.values(t.socials ?? {}).some((v) => typeof v === 'string' && v.trim() !== '');
}

/** Curve tokens are `curve`; graduated and plain AMM tokens trade in a pool. */
export function tokenVenue(t: Pick<TokenWithStats, 'status'>): 'curve' | 'pool' | 'none' {
  if (t.status === 'curve') return 'curve';
  if (t.status === 'graduated' || t.status === 'amm') return 'pool';
  return 'none';
}

export function matchesFilters(t: TokenWithStats, f: Filters, w: Window, now: number): boolean {
  const s = t.stats;
  if (!inRange(s.liquidityQuote, f.liquidity)) return false;
  if (!inRange(s.mcapQuote, f.mcap)) return false;
  if (!inRange(String(ageMinutes(t.createdAt, now)), f.age)) return false;
  const tx = s.txns[w];
  if (!inRange(String(tx.buys + tx.sells), f.txns)) return false;
  if (!inRange(s.volumeQuote[w], f.volume)) return false;
  if (!inRange(String(s.makers[w]), f.makers)) return false;
  if (f.status !== 'all' && tokenVenue(t) !== f.status) return false;
  if (f.socials && !hasSocials(t)) return false;
  if (f.maxCreatorPct !== null && compareDec(s.risk.creatorPct, f.maxCreatorPct) > 0) return false;
  return true;
}

export function applyFilters(
  rows: readonly TokenWithStats[],
  f: Filters,
  w: Window,
  now: number,
): TokenWithStats[] {
  if (isEmptyFilters(f)) return rows.slice();
  return rows.filter((t) => matchesFilters(t, f, w, now));
}
