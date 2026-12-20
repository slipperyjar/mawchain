/** `/gainers` — biggest risers and fallers over the window (P12 §1). */
import { useMemo } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { TokenSort } from '@degen/sdk';
import type { Window } from '@degen/types';
import { SegmentedControl } from '@degen/ui';
import { useTokenList } from '../data/tokens';
import { moversOf, type MoverSide as Side } from '../lib/movers';
import { TokenListView, isWindow } from '../components/TokenListView';
import { usePageTitle } from '../lib/title';

const SORT_OF: Record<Window, TokenSort> = {
  m5: 'change5m',
  h1: 'change1h',
  h6: 'change6h',
  h24: 'change24h',
};

export default function Gainers() {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const w = isWindow(search.w) ? search.w : 'h1';
  const side: Side = search.side === 'losers' ? 'losers' : 'gainers';
  usePageTitle(side === 'gainers' ? 'Gainers' : 'Losers');
  const list = useTokenList(
    { sort: SORT_OF[w], order: side === 'gainers' ? 'desc' : 'asc', status: 'all' },
    100,
    100,
  );
  const rows = useMemo(() => moversOf(list.rows, w, side), [list.rows, w, side]);
  return (
    <div className="page grid gap-gap">
      <header className="flex flex-col gap-1">
        <h1 className="text-22 font-semibold text-bone">Gainers and losers</h1>
        <p className="text-13 text-bone-dim">Top 100 movers by price change over the window.</p>
      </header>
      <TokenListView
        label={side === 'gainers' ? 'Top gainers' : 'Top losers'}
        rows={rows}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.refetch()}
        defaultWindow="h1"
        windowTitle="Change"
        toolbarStart={
          <SegmentedControl<Side>
            label="Direction"
            size="sm"
            value={side}
            onChange={(next) =>
              void navigate({
                to: '.',
                search: ((prev: Record<string, unknown>) => ({ ...prev, side: next })) as never,
                replace: true,
              })
            }
            options={[
              { value: 'gainers', label: 'Gainers' },
              { value: 'losers', label: 'Losers' },
            ]}
          />
        }
        empty={
          <p className="py-6 text-center text-14 text-bone-dim">
            No price moves in this window yet.
          </p>
        }
      />
    </div>
  );
}
