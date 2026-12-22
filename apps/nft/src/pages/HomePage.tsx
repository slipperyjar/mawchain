/**
 * Explore (P15 §1) in the MAW look (03 §11): a fluted-glass hero with the featured drop in its
 * ripple, then trending collections over 1h / 24h / 7d (floor, change, volume, sales, owners,
 * listings), live drops, upcoming drops with chain-synced timers and new collections.
 */
import { useDegen } from '@degen/react';
import type { NftCollection } from '@degen/types';
import {
  Badge,
  Change,
  DataTable,
  EmptyState,
  ErrorState,
  Eyebrow,
  GlassBackdrop,
  MawRipple,
  MonoValue,
  SectionHead,
  SegmentedControl,
  Skeleton,
  cleanText,
  formatBps,
  formatCount,
  type Column,
} from '@degen/ui';
import { DENOM } from '@degen/config';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { CollectionTile } from '../components/CollectionTile';
import { Degen } from '../components/Degen';
import { LinkButton } from '../components/LinkButton';
import { MintProgress } from '../components/MintProgress';
import { NftImage } from '../components/NftImage';
import { Timer } from '../components/Timer';
import { nftKeys } from '../hooks/keys';
import { useChainClock } from '../hooks/useChainClock';
import { useMarketFeeBps, useMintFeeBps } from '../hooks/useChainParams';
import { fmtDegen } from '../lib/money';
import { activePhaseIndex, nextPhase } from '../lib/phases';
import type { HomeWindow } from '../router';

const WINDOWS: Array<{ value: HomeWindow; label: string }> = [
  { value: 'h1', label: '1h' },
  { value: 'h24', label: '24h' },
  { value: 'd7', label: '7d' },
];

/** Rings around the featured art: k steps out, fading (the MAW ripple, 03 §11.3). */
const RINGS = [
  { k: 1, o: 0.9 },
  { k: 2, o: 0.6 },
  { k: 3, o: 0.36 },
  { k: 4, o: 0.18 },
] as const;

function Section({
  id,
  index,
  title,
  marking,
  children,
  aside,
}: {
  id: string;
  index: string;
  title: string;
  marking: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className="grid gap-gap scroll-mt-24" id={id} aria-labelledby={`${id}-title`}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <SectionHead
          id={`${id}-title`}
          index={index}
          mark={marking}
          title={title}
          className="nft-sh--md"
        />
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
      <div className="grid grid-cols-2 gap-gap md:grid-cols-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} height={280} />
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

/** The drop minting now (or the next one) inside the ripple; the bare ripple when there is none. */
function FeaturedDrop({ c }: { c: NftCollection | null }) {
  const { now } = useChainClock();
  if (!c) {
    return (
      <div className="hidden justify-items-center lg:grid" aria-hidden>
        <MawRipple rings={9} className="w-[280px] text-bone" />
      </div>
    );
  }
  const live = activePhaseIndex(c.phases, now);
  const phase = live !== null ? c.phases[live] : nextPhase(c.phases, now);
  const name = cleanText(c.name, 48) || c.symbol;
  return (
    <section aria-label="Featured drop" className="nft-feature">
      <div className="nft-rings" aria-hidden>
        {RINGS.map((ring) => (
          <span key={ring.k} style={{ '--k': ring.k, '--o': ring.o } as CSSProperties} />
        ))}
        <span className="nft-rings__art">
          <NftImage src={c.image} alt="" loading="eager" />
        </span>
      </div>
      <div className="nft-feature__info">
        <Eyebrow>{live !== null ? 'Minting now' : 'Next drop'}</Eyebrow>
        <a
          href={`/drops/${c.address}`}
          className="flex min-w-0 max-w-full items-center gap-2 text-18 font-semibold tracking-tight text-bone no-underline hover:underline lg:text-22"
        >
          <span className="min-w-0 truncate">{name}</span>
          {c.verified && <Badge kind="VERIFIED" />}
        </a>
        {phase && (
          <span className="flex flex-wrap items-baseline gap-x-2 text-14 text-bone-dim">
            {cleanText(phase.name, 32)}
            <MonoValue className="text-16 text-bone">
              {BigInt(phase.price) === 0n ? 'Free' : fmtDegen(phase.price)}
            </MonoValue>
            {BigInt(phase.price) === 0n ? null : DENOM.display}
            {live === null && (
              <span>
                · starts <Timer to={phase.start} className="text-bone" />
              </span>
            )}
          </span>
        )}
        <MintProgress minted={c.minted} max={c.maxSupply} className="w-full max-w-[240px]" />
      </div>
    </section>
  );
}

function Hero({ featured }: { featured: NftCollection | null }) {
  const marketFee = useMarketFeeBps();
  const mintFee = useMintFeeBps();
  return (
    <section className="nft-hero dg-glass-host" aria-labelledby="market-title">
      <GlassBackdrop variant="hero" />
      <div className="grid gap-4">
        <Eyebrow index="01">Market</Eyebrow>
        <h1 id="market-title" className="nft-title">
          Mint, trade, sweep
          <span className="nft-title__soft nft-title__soft--break">collections in DEGEN</span>
        </h1>
        <p className="nft-lead">
          Mint live drops, list what you hold and sweep a floor in one transaction. Every sale
          settles on chain with the creator royalty.
        </p>
        <div className="nft-hero__actions">
          <LinkButton
            href="/create"
            variant="primary"
            size="lg"
            iconEnd={<ArrowRight size={18} strokeWidth={1.75} aria-hidden />}
          >
            Launch collection
          </LinkButton>
          <LinkButton href="#live" size="lg">
            Live drops
          </LinkButton>
        </div>
        {(marketFee !== null || mintFee !== null) && (
          <ul className="nft-hero__facts" aria-label="Market fees">
            {marketFee !== null && (
              <li>
                Market fee <b>{formatBps(marketFee)}</b>
              </li>
            )}
            {mintFee !== null && (
              <li>
                Mint fee <b>{formatBps(mintFee)}</b>
              </li>
            )}
            <li>
              Royalty <b>set by the creator</b>
            </li>
          </ul>
        )}
      </div>
      <FeaturedDrop c={featured} />
    </section>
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

  const featured = live.data?.[0] ?? upcoming.data?.[0] ?? null;

  return (
    <div className="nft-page max-w-[1320px]">
      <Hero featured={featured} />

      <Section
        id="trending"
        index="02"
        title="Trending collections"
        marking="Trending"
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
          empty={<EmptyState compact phrase="No sales yet." hint="Try a longer window." />}
        />
      </Section>

      <Section id="live" index="03" title="Live drops" marking="Minting now">
        <TileGrid q={live} empty="No drop is minting right now." />
      </Section>

      <Section id="upcoming" index="04" title="Upcoming drops" marking="Scheduled">
        <TileGrid q={upcoming} empty="No drop is scheduled yet." />
      </Section>

      <Section id="new" index="05" title="New collections" marking="Just launched">
        <TileGrid q={{ ...fresh, data: fresh.data?.items }} empty="No collections yet." />
      </Section>
    </div>
  );
}
