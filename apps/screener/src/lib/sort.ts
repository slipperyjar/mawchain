/**
 * Column sorting of the token tables (P12 §1): comparators on Dec strings (never floats) and the
 * `sort=<column>:<asc|desc>` URL form. Txns, volume and makers follow the ranking window.
 */
import { compareDec } from '@degen/sdk/amount';
import type { TokenWithStats, Window } from '@degen/types';

export type SortDir = 'asc' | 'desc';
export interface SortState {
  id: SortColumn;
  dir: SortDir;
}

export const SORT_COLUMNS = [
  'rank',
  'token',
  'price',
  'age',
  'txns',
  'volume',
  'makers',
  'm5',
  'h1',
  'h6',
  'h24',
  'liquidity',
  'mcap',
  'status',
] as const;
export type SortColumn = (typeof SORT_COLUMNS)[number];

/** Columns whose first click sorts descending (numbers); text and rank start ascending. */
export const DESC_FIRST: ReadonlySet<SortColumn> = new Set([
  'price',
  'txns',
  'volume',
  'makers',
  'm5',
  'h1',
  'h6',
  'h24',
  'liquidity',
  'mcap',
]);

export function isSortColumn(v: unknown): v is SortColumn {
  return typeof v === 'string' && (SORT_COLUMNS as readonly string[]).includes(v);
}

export function sortToParam(s: SortState | null): string | undefined {
  return s ? `${s.id}:${s.dir}` : undefined;
}

export function sortFromParam(v: unknown): SortState | null {
  if (typeof v !== 'string') return null;
  const [id, dir] = v.split(':');
  if (!isSortColumn(id) || (dir !== 'asc' && dir !== 'desc')) return null;
  return { id, dir };
}

const num = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0);

/** Curve progress first (by bps), then pools; used by the status column. */
function statusKey(t: TokenWithStats): number {
  if (t.status === 'curve') return t.stats.curve?.progressBps ?? 0;
  if (t.status === 'graduated' || t.status === 'amm') return 20_000;
  return -1;
}

/** Comparator for a column (ascending); `rankOf` gives the server (trending) position. */
export function comparator(
  id: SortColumn,
  w: Window,
  rankOf: (t: TokenWithStats) => number,
): (a: TokenWithStats, b: TokenWithStats) => number {
  switch (id) {
    case 'rank':
      return (a, b) => num(rankOf(a), rankOf(b));
    case 'token':
      return (a, b) => a.symbol.localeCompare(b.symbol, 'en', { sensitivity: 'base' });
    case 'price':
      return (a, b) => compareDec(a.stats.priceQuote, b.stats.priceQuote);
    case 'age':
      // youngest first when ascending
      return (a, b) => num(b.createdAt, a.createdAt);
    case 'txns':
      return (a, b) =>
        num(
          a.stats.txns[w].buys + a.stats.txns[w].sells,
          b.stats.txns[w].buys + b.stats.txns[w].sells,
        );
    case 'volume':
      return (a, b) => compareDec(a.stats.volumeQuote[w], b.stats.volumeQuote[w]);
    case 'makers':
      return (a, b) => num(a.stats.makers[w], b.stats.makers[w]);
    case 'm5':
    case 'h1':
    case 'h6':
    case 'h24':
      return (a, b) => compareDec(a.stats.change[id], b.stats.change[id]);
    case 'liquidity':
      return (a, b) => compareDec(a.stats.liquidityQuote, b.stats.liquidityQuote);
    case 'mcap':
      return (a, b) => compareDec(a.stats.mcapQuote, b.stats.mcapQuote);
    case 'status':
      return (a, b) => num(statusKey(a), statusKey(b));
  }
}

/** Stable sort of rows (ties keep the incoming order). */
export function sortRows(
  rows: readonly TokenWithStats[],
  s: SortState | null,
  w: Window,
  rankOf: (t: TokenWithStats) => number,
): TokenWithStats[] {
  if (!s) return rows.slice();
  const cmp = comparator(s.id, w, rankOf);
  const dir = s.dir === 'asc' ? 1 : -1;
  return rows
    .map((r, i) => [r, i] as const)
    .sort((a, b) => cmp(a[0], b[0]) * dir || a[1] - b[1])
    .map(([r]) => r);
}
