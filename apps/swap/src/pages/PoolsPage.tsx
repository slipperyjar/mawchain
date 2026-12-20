/**
 * `/pools` — every AMM pool (P10 §3): pair, fee tier, TVL, 24h volume and fees, APR and where the
 * pool came from (a graduated coin or a user). Sorting is done by the indexer, rows page in as the
 * table scrolls. Values are in DEGEN: the indexer prices pools through their DEGEN side.
 */
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { usePools } from '@degen/react';
import { links } from '@degen/sdk';
import type { Pool } from '@degen/types';
import {
  Badge,
  Compact,
  DataTable,
  EmptyState,
  MonoValue,
  NotchedCard,
  SegmentedControl,
  formatBps,
  formatPct,
  type Column,
} from '@degen/ui';
import { BRAND, DENOM } from '@degen/config';
import { ExternalButton, RouteButton } from '../components/LinkButton.tsx';
import { PageHead } from '../components/PageHead.tsx';
import { PairLabel } from '../components/PairLabel.tsx';
import { humanizeError } from '../lib/errors.ts';

type PoolSort = 'tvl' | 'volume24h' | 'new';

const SORTS: Array<{ value: PoolSort; label: string }> = [
  { value: 'tvl', label: 'TVL' },
  { value: 'volume24h', label: 'Volume 24h' },
  { value: 'new', label: 'New' },
];

export const POOLS_EMPTY = 'No pools yet. Graduate a coin on Pump or create one.';

const unit = <span className="text-bone-faint"> {DENOM.display}</span>;

const COLUMNS: Array<Column<Pool>> = [
  {
    id: 'pair',
    header: 'Pair',
    width: 'minmax(180px, 2fr)',
    cell: (p) => <PairLabel denom0={p.denom0} denom1={p.denom1} />,
  },
  {
    id: 'fee',
    header: 'Fee',
    width: '72px',
    align: 'right',
    cell: (p) => <MonoValue tone="dim">{formatBps(p.feeBps, 2)}</MonoValue>,
  },
  {
    id: 'tvl',
    header: 'TVL',
    align: 'right',
    cell: (p) => <Compact value={p.stats.tvlQuote} suffix={unit} />,
  },
  {
    id: 'volume',
    header: 'Volume 24h',
    align: 'right',
    hideOnMobile: true,
    cell: (p) => <Compact value={p.stats.volumeQuote24h} suffix={unit} />,
  },
  {
    id: 'fees',
    header: 'Fees 24h',
    align: 'right',
    hideOnMobile: true,
    cell: (p) => <Compact value={p.stats.feesQuote24h} suffix={unit} />,
  },
  {
    id: 'apr',
    header: 'APR',
    width: '88px',
    align: 'right',
    cell: (p) =>
      p.stats.aprPct === null ? (
        <MonoValue tone="faint">—</MonoValue>
      ) : (
        <MonoValue>{formatPct(p.stats.aprPct, 1)}</MonoValue>
      ),
  },
  {
    id: 'source',
    header: 'Source',
    width: '112px',
    align: 'right',
    hideOnMobile: true,
    cell: (p) =>
      p.source === 'graduation' ? <Badge kind="GRADUATED" /> : <Badge tone="khaki">User</Badge>,
  },
];

export function PoolsPage() {
  const [sort, setSort] = useState<PoolSort>('tvl');
  const navigate = useNavigate();
  const pools = usePools(sort);

  return (
    <div className="swap-page swap-page--wide">
      <PageHead
        eyebrow={`${BRAND.short} Swap · liquidity`}
        title="Pools"
        lead={`Every pool on the network. Values are in ${DENOM.display}.`}
        aside={
          <RouteButton
            to="/create"
            size="sm"
            variant="primary"
            icon={<Plus size={14} aria-hidden />}
          >
            Create pool
          </RouteButton>
        }
      />
      <NotchedCard
        title="All pools"
        actions={
          <SegmentedControl<PoolSort>
            label="Sort pools"
            size="sm"
            options={SORTS}
            value={sort}
            onChange={setSort}
          />
        }
        flush
      >
        <DataTable<Pool>
          label="Pools"
          columns={COLUMNS}
          rows={pools.pools}
          rowKey={(p) => String(p.id)}
          loading={pools.isLoading}
          error={pools.isError ? humanizeError(pools.error).title : undefined}
          onRetry={() => void pools.refetch()}
          manualSort
          onRowClick={(p) => void navigate({ to: '/pool/$id', params: { id: String(p.id) } })}
          onEndReached={() => {
            if (pools.hasMore && !pools.isFetchingNextPage) void pools.loadMore();
          }}
          height="calc(100dvh - 340px)"
          empty={
            <EmptyState
              phrase={POOLS_EMPTY}
              hint="Coins that sell out their curve move here with burned LP."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <ExternalButton href={links().pump.home()} size="sm">
                    Open Pump
                  </ExternalButton>
                  <RouteButton to="/create" size="sm" variant="primary">
                    Create pool
                  </RouteButton>
                </div>
              }
            />
          }
        />
      </NotchedCard>
    </div>
  );
}
