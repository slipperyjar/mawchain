/** `/` — trending table with network stats and the Top boosted strip (P12 §1). */
import { useSearch } from '@tanstack/react-router';
import { useTokenList } from '../data/tokens';
import { MarketStats, TopBoosted } from '../components/MarketStrip';
import { TokenListView, isWindow } from '../components/TokenListView';
import { usePageTitle } from '../lib/title';

export default function Home() {
  usePageTitle('Trending');
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const w = isWindow(search.w) ? search.w : 'h1';
  const list = useTokenList({ sort: 'trending', window: w, status: 'all' });
  return (
    <div className="page grid gap-gap-lg">
      <MarketStats />
      <TopBoosted />
      <TokenListView
        label="Trending tokens"
        rows={list.rows}
        loading={list.loading}
        error={list.error}
        onRetry={() => void list.refetch()}
        defaultWindow="h1"
        onEndReached={list.loadMore}
      />
    </div>
  );
}
