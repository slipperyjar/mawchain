/** `/new` — newest tokens first, live over WS `tokens:new` (P12 §1). */
import { useMemo } from 'react';
import { withFresh, useNewTokens } from '../data/live';
import { useTokenList } from '../data/tokens';
import { TokenListView } from '../components/TokenListView';
import { usePageTitle } from '../lib/title';

export default function NewPairs() {
  usePageTitle('New pairs');
  const list = useTokenList({ sort: 'new', status: 'all' });
  const fresh = useNewTokens(true);
  const rows = useMemo(() => withFresh(fresh, list.rows), [fresh, list.rows]);
  return (
    <div className="page grid gap-gap">
      <header className="flex flex-col gap-1">
        <h1 className="text-22 font-semibold text-bone">New pairs</h1>
        <p className="text-13 text-bone-dim">
          Every token, newest first. New launches drop in live.
        </p>
      </header>
      <TokenListView
        label="New tokens"
        rows={rows}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.refetch()}
        ranked={false}
        defaultWindow="m5"
        windowTitle="Stats"
        onEndReached={list.loadMore}
        empty={<p className="py-6 text-center text-14 text-bone-dim">Nothing deployed yet.</p>}
      />
    </div>
  );
}
