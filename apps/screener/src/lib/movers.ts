/** Gainers/losers selection (P12 §1): the API sorts by change, this keeps only the right sign. */
import { signOf } from '@degen/sdk/amount';
import type { TokenWithStats, Window } from '@degen/types';

export type MoverSide = 'gainers' | 'losers';

/** Keeps only tokens that moved the right way in the window. */
export function moversOf(
  rows: readonly TokenWithStats[],
  w: Window,
  side: MoverSide,
): TokenWithStats[] {
  const want = side === 'gainers' ? 1 : -1;
  return rows.filter((t) => signOf(t.stats.change[w]) === want);
}
