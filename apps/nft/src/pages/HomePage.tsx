/**
 * Explore (P15 §1): trending collections over 1h / 24h / 7d (floor, change, volume, sales,
 * owners, listings), live drops, upcoming drops with chain-synced timers, new collections.
 */
import { useDegen } from '@degen/react';
import type { NftCollection } from '@degen/types';
import {
  Badge,
  Change,
  DataTable,
  EmptyState,
  ErrorState,
  SegmentedControl,
  Skeleton,
  cleanText,
  formatCount,
  type Column,
} from '@degen/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { CollectionTile } from '../components/CollectionTile';
import { Degen } from '../components/Degen';
import { LinkButton } from '../components/LinkButton';
import { NftImage } from '../components/NftImage';
import { nftKeys } from '../hooks/keys';
import type { HomeWindow } from '../router';

const WINDOWS: Array<{ value: HomeWindow; label: string }> = [
  { value: 'h1', label: '1h' },
  { value: 'h24', label: '24h' },
  { value: 'd7', label: '7d' },
];

function Section({
  title,
  marking,
  children,
  aside,
}: {
  title: string;
  marking: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className="grid gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="mark">{marking}</span>
          <h2 className="m-0 text-22 font-semibold text-bone">{title}</h2>
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}

function TileGrid({
  q,
  empty,
}: {
  q: { data?: NftCollection[]; isLoading: boolean; isError: boolean; refetch: () => unknown };
  empty: string;
}) {
  if (q.isError) return <ErrorState compact onRetry={() => void q.refetch()} />;
  if (q.isLoading)
    return (
      <div className="grid grid-cols-2 gap-gap md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} height={260} />
        ))}
      </div>
    );
  if (!q.data?.length) return <EmptyState compact phrase={empty} />;
  return (
    <div className="grid grid-cols-2 gap-gap md:grid-cols-3 lg:grid-cols-4">
      {q.data.map((c) => (
        <CollectionTile key={c.address} c={c} />
      ))}
    </div>
  );
}

export function HomePage() {
  const { api } = useDegen();
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });
  const w: HomeWindow = search.w ?? 'h24';

  const trending = useQuery({
    queryKey: nftKeys.collections({ sort: 'trending', window: w }),
    queryFn: ({ signal }) => api.nftCollections({ sort: 'trending', window: w, limit: 20 }, signal),
    refetchInterval: 30_000,
  });
  const live = useQuery({
    queryKey: nftKeys.drops('live'),
    queryFn: ({ signal }) => api.nftDrops('live', signal),
    refetchInterval: 20_000,
  });
  const upcoming = useQuery({
    queryKey: nftKeys.drops('upcoming'),
    queryFn: ({ signal }) => api.nftDrops('upcoming', signal),
    refetchInterval: 60_000,
  });
  const fresh = useQuery({
    queryKey: nftKeys.collections({ sort: 'new' }),
    queryFn: ({ signal }) => api.nftCollections({ sort: 'new', limit: 8 }, signal),
    refetchInterval: 60_000,
  });

  const columns: Array<Column<NftCollection>> = [
    {
      id: 'name',
      header: 'Collection',
      width: 'minmax(200px, 2.4fr)',
      cell: (c, i) => (
        <span className="flex min-w-0 items-center gap-3">
          <span className="w-6 font-mono text-12 text-bone-faint">{i + 1}</span>
          <NftImage src={c.image} alt="" className="w-9 shrink-0" />
          <span className="truncate font-semibold text-bone">
            {cleanText(c.name, 64) || c.symbol}
          </span>
          {c.verified && <Badge kind="VERIFIED" />}
        </span>
      ),
    },
    {
      id: 'floor',
      header: 'Floor',
      align: 'right',
      cell: (c) => <Degen value={c.stats.floor} />,
    },
    {
      id: 'change',
      header: `${WINDOWS.find((x) => x.value === w)?.label} %`,
      align: 'right',
      cell: (c) => <Change value={c.stats.windows?.[w]?.changePct ?? null} />,
    },
    {
      id: 'volume',
      header: 'Volume',
      align: 'right',
      cell: (c) => <Degen value={c.stats.windows?.[w]?.volume ?? '0'} compact />,
    },
    {
      id: 'sales',
      header: 'Sales',
      align: 'right',
      hideOnMobile: true,
      cell: (c) => (
        <span className="font-mono">{formatCount(c.stats.windows?.[w]?.sales ?? 0)}</span>
      ),
    },
    {
      id: 'owners',
      header: 'Owners',
      align: 'right',
      hideOnMobile: true,
      cell: (c) => <span className="font-mono">{formatCount(c.stats.owners)}</span>,
    },
    {
      id: 'listed',
      header: 'Listed',
      align: 'right',
      hideOnMobile: true,
      cell: (c) => <span className="font-mono">{formatCount(c.stats.listed)}</span>,
    },
  ];

  return (
    <div className="mx-auto grid w-full max-w-[1320px] gap-8 px-4 py-5 md:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="mark">[ LOT REGISTRY ]</span>
          <h1 className="m-0 font-display text-36 uppercase text-bone">Market</h1>
          <p className="m-0 text-14 text-bone-dim">
            Mint drops, trade collections, sweep floors. Prices in DEGEN.
          </p>
        </div>
        <LinkButton href="/create" variant="primary">
          Launch collection
        </LinkButton>
      </header>

      <Section
        title="Trending collections"
        marking="[ UNIT-01 ]"
        aside={
          <SegmentedControl
            label="Trending window"
            size="sm"
            options={WINDOWS}
            value={w}
            onChange={(v) => void navigate({ search: v === 'h24' ? {} : { w: v }, replace: true })}
          />
        }
      >
        <DataTable
          label="Trending collections"
          columns={columns}
          rows={trending.data?.items}
          rowKey={(c) => c.address}
          loading={trending.isLoading}
          error={trending.isError ? 'Could not load collections' : undefined}
          onRetry={() => void trending.refetch()}
          manualSort
          height="auto"
          onRowClick={(c) => void navigate({ to: '/c/$addr', params: { addr: c.address } })}
          empty={
            <EmptyState
              compact
              phrase="No movement in the trench."
              hint="No sales in this window yet."
            />
          }
        />
      </Section>

      <Section title="Live drops" marking="[ UNIT-02 ] [ LIVE ]">
        <TileGrid q={live} empty="Radio silent. No drop is minting." />
      </Section>

      <Section title="Upcoming" marking="[ UNIT-03 ]">
        <TileGrid q={upcoming} empty="Nothing scheduled yet." />
      </Section>

      <Section title="New collections" marking="[ UNIT-04 ]">
        <TileGrid q={{ ...fresh, data: fresh.data?.items }} empty="Nothing deployed yet." />
      </Section>
    </div>
  );
}
