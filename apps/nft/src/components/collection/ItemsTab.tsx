/**
 * Items of a collection (P15 §2): trait filters, Listed only, price range, sorts, grid or table,
 * infinite scroll with a virtualized window, and the sweep slider ("N cheapest" into the cart).
 * Filters live in the URL. A price range only matches listed items; with the cheapest-first sort,
 * pages stop loading once prices pass the upper bound.
 */
import { DENOM } from '@degen/config';
import { useDegen, useNftItems } from '@degen/react';
import type { NftItemSort } from '@degen/sdk';
import type { NftCollection, NftItem } from '@degen/types';
import {
  Button,
  cleanText,
  DataTable,
  EmptyState,
  ErrorState,
  Eyebrow,
  Input,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  Switch,
  formatCount,
  sanitizeAmountTyping,
  useIsMobile,
  type Column,
} from '@degen/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { LayoutGrid, Rows3, SlidersHorizontal } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { nftKeys } from '../../hooks/keys';
import { MAX_CART, sweepCollection, toCartLine, cartTotal } from '../../lib/cart';
import {
  countSelected,
  inPriceRange,
  parseTraits,
  serializeTraits,
  type CollectionSearch,
  type TraitSelection,
} from '../../lib/filters';
import { fmtDegen, rangeBound } from '../../lib/money';
import { useCart } from '../../state/cart';
import { useUi } from '../../state/ui';
import { Degen } from '../Degen';
import { ItemCard, RankPlate } from '../ItemCard';
import { itemLabel, NftImage } from '../NftImage';
import { ProfileLink } from '../ProfileLink';
import { TraitChips, TraitFilters } from './TraitFilters';

const SORTS: Array<{ value: NftItemSort; label: string }> = [
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'rarity', label: 'Rarity' },
  { value: 'recent', label: 'Recently minted' },
  { value: 'id', label: 'Item number' },
];

export function gridColumns(width: number, size: 'm' | 'l'): number {
  const base = width < 520 ? 2 : width < 860 ? 3 : width < 1120 ? 4 : 5;
  return size === 'l' ? Math.max(1, base - 1) : base;
}

function PriceRange({
  min,
  max,
  onCommit,
}: {
  min?: string;
  max?: string;
  onCommit: (min: string | undefined, max: string | undefined) => void;
}) {
  const [lo, setLo] = useState(min ?? '');
  const [hi, setHi] = useState(max ?? '');
  useEffect(() => setLo(min ?? ''), [min]);
  useEffect(() => setHi(max ?? ''), [max]);
  const commit = () => onCommit(lo || undefined, hi || undefined);
  const bad =
    lo && hi && rangeBound(lo) !== null && rangeBound(hi) !== null
      ? (rangeBound(lo) as bigint) > (rangeBound(hi) as bigint)
      : false;
  return (
    <form
      className="flex w-full items-start gap-2 sm:w-auto"
      onSubmit={(e) => {
        e.preventDefault();
        commit();
      }}
    >
      <Input
        label="Min price"
        mono
        inputMode="decimal"
        placeholder="0"
        value={lo}
        onChange={(e) => setLo(sanitizeAmountTyping(e.target.value, 6))}
        onBlur={commit}
        suffix={DENOM.display}
        wrapperClassName="min-w-0 flex-1 sm:w-44 sm:flex-none"
      />
      <Input
        label="Max price"
        mono
        inputMode="decimal"
        placeholder="Any"
        value={hi}
        onChange={(e) => setHi(sanitizeAmountTyping(e.target.value, 6))}
        onBlur={commit}
        suffix={DENOM.display}
        error={bad ? 'Max below min' : undefined}
        wrapperClassName="min-w-0 flex-1 sm:w-44 sm:flex-none"
      />
    </form>
  );
}

function SweepBar({
  c,
  me,
  traits,
  min,
  max,
}: {
  c: NftCollection;
  me: string | null;
  traits: TraitSelection;
  min: bigint | null;
  max: bigint | null;
}) {
  const { api } = useDegen();
  const lines = useCart((s) => s.lines);
  const setLines = useCart((s) => s.set);
  const openCart = useUi((s) => s.setCartOpen);
  const q = useQuery({
    queryKey: [...nftKeys.itemsOf(c.address), 'sweep', serializeTraits(traits) ?? ''],
    queryFn: ({ signal }) =>
      api.nftItems(c.address, { listed: true, sort: 'price_asc', traits, limit: 60 }, signal),
    staleTime: 10_000,
  });
  const candidates = useMemo(
    () =>
      (q.data?.items ?? [])
        .filter((it) => it.listing && it.listing.seller !== me)
        .filter((it) => inPriceRange(it.listing ? BigInt(it.listing.price) : null, min, max))
        .map((it) => toCartLine(it, c))
        .filter((l): l is NonNullable<typeof l> => l !== null),
    [q.data, me, min, max, c],
  );
  const mine = lines.filter((l) => l.collection === c.address);
  const others = lines.length - mine.length;
  const cap = Math.min(MAX_CART - others, candidates.length);
  const n = Math.min(mine.length, cap);
  if (c.stats.listed === 0 || !c.transferable) return null;
  return (
    <div className="nft-glass flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="text-14 font-semibold text-bone">Sweep</span>
      <label className="flex min-w-[180px] flex-1 items-center gap-3">
        <span className="dg-sr-only">Number of cheapest listings to sweep</span>
        <input
          type="range"
          className="nft-range"
          min={0}
          max={Math.max(0, cap)}
          step={1}
          value={n}
          disabled={cap === 0}
          onChange={(e) =>
            setLines(sweepCollection(lines, c.address, candidates, Number(e.target.value), me))
          }
        />
        <span className="w-10 text-right font-mono text-16 text-bone">{n}</span>
      </label>
      <span className="text-13 text-bone-dim">
        {n > 0 ? (
          <>
            {n} cheapest · <Degen value={cartTotal(mine)} />
          </>
        ) : (
          `Slide to pick up to ${Math.max(0, cap)} cheapest`
        )}
      </span>
      <Button size="sm" variant="buy" disabled={lines.length === 0} onClick={() => openCart(true)}>
        Review cart
      </Button>
    </div>
  );
}

function VirtualGrid({
  items,
  c,
  me,
  size,
  hasMore,
  loadingMore,
  loadMore,
}: {
  items: NftItem[];
  c: NftCollection;
  me: string | null;
  size: 'm' | 'l';
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth);
      setOffset(el.getBoundingClientRect().top + window.scrollY);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const cols = gridColumns(width || 800, size);
  const rows = Math.ceil(items.length / cols);
  const v = useWindowVirtualizer({
    count: rows,
    estimateSize: () => Math.round((width || 800) / cols) + 120,
    overscan: 3,
    scrollMargin: offset,
  });
  const virtual = v.getVirtualItems();
  const last = virtual[virtual.length - 1]?.index ?? -1;
  useEffect(() => {
    if (hasMore && !loadingMore && last >= rows - 2) loadMore();
  }, [last, rows, hasMore, loadingMore, loadMore]);
  return (
    <div ref={ref} className="relative w-full" style={{ height: v.getTotalSize() }}>
      {virtual.map((row) => (
        <div
          key={row.key}
          data-index={row.index}
          ref={v.measureElement}
          className="absolute left-0 top-0 grid w-full gap-gap pb-gap"
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            transform: `translateY(${row.start - v.options.scrollMargin}px)`,
          }}
        >
          {items.slice(row.index * cols, row.index * cols + cols).map((it) => (
            <ItemCard key={it.id} item={it} collection={c} me={me} size={size} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function ItemsTab({
  c,
  search,
  me,
}: {
  c: NftCollection;
  search: CollectionSearch;
  me: string | null;
}) {
  const { api } = useDegen();
  const navigate = useNavigate({ from: '/c/$addr' });
  const mobile = useIsMobile();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const traits = useMemo(() => parseTraits(search.traits), [search.traits]);
  const min = rangeBound(search.min);
  const max = rangeBound(search.max);
  const ranged = min !== null || max !== null;
  const listed = search.listed === 1 || ranged;
  const sort: NftItemSort = search.sort ?? 'price_asc';
  const view = search.view ?? 'grid';
  const size = search.size ?? 'm';

  const traitQ = useQuery({
    queryKey: nftKeys.traits(c.address),
    queryFn: ({ signal }) => api.nftTraits(c.address, signal),
    staleTime: 60_000,
  });
  const q = useNftItems(c.address, { listed, sort, traits, limit: 60 });
  const items = useMemo(
    () =>
      ranged
        ? q.items.filter((it) =>
            inPriceRange(it.listing ? BigInt(it.listing.price) : null, min, max),
          )
        : q.items,
    [q.items, ranged, min, max],
  );
  // cheapest first: once the last loaded price is above the bound, later pages cannot match
  const pastMax =
    sort === 'price_asc' &&
    max !== null &&
    q.items.length > 0 &&
    (() => {
      const lastPrice = q.items[q.items.length - 1]?.listing?.price;
      return lastPrice !== undefined && BigInt(lastPrice) > max;
    })();
  const hasMore = !!q.hasMore && !pastMax;

  const set = (patch: Partial<CollectionSearch>) =>
    void navigate({
      search: (prev) =>
        Object.fromEntries(
          Object.entries({ ...prev, ...patch }).filter(([, v]) => v !== undefined),
        ) as CollectionSearch,
      replace: true,
      resetScroll: false,
    });
  const setTraits = (sel: TraitSelection) => set({ traits: serializeTraits(sel) });

  const filters = traitQ.isLoading ? (
    <Skeleton height={240} />
  ) : traitQ.isError ? (
    <ErrorState compact onRetry={() => void traitQ.refetch()} />
  ) : (
    <TraitFilters traits={traitQ.data ?? []} selection={traits} onChange={setTraits} />
  );

  const columns: Array<Column<NftItem>> = [
    {
      id: 'item',
      header: 'Item',
      width: 'minmax(200px, 2fr)',
      cell: (it) => (
        <span className="flex min-w-0 items-center gap-3">
          <NftImage
            src={it.image}
            id={it.id}
            alt=""
            className="nft-thumb w-10 shrink-0"
            unrevealed={false}
          />
          <span className="min-w-0">
            <span className="block truncate text-bone">
              {cleanText(it.name, 64) || itemLabel(it.id)}
            </span>
            <span className="font-mono text-12 text-bone-faint">{itemLabel(it.id)}</span>
          </span>
        </span>
      ),
    },
    {
      id: 'rank',
      header: 'Rank',
      cell: (it) => <RankPlate rank={it.rarityRank} of={c.minted} />,
      hideOnMobile: true,
    },
    {
      id: 'price',
      header: 'Price',
      align: 'right',
      cell: (it) => <Degen value={it.listing?.price ?? null} />,
    },
    {
      id: 'last',
      header: 'Last sale',
      align: 'right',
      hideOnMobile: true,
      cell: (it) => <Degen value={it.lastSale} />,
    },
    {
      id: 'offer',
      header: 'Best offer',
      align: 'right',
      hideOnMobile: true,
      cell: (it) => <Degen value={it.bestOffer?.pricePerItem ?? null} />,
    },
    {
      id: 'owner',
      header: 'Owner',
      hideOnMobile: true,
      cell: (it) => <ProfileLink address={it.listing?.seller ?? it.owner} name={it.ownerName} />,
    },
  ];

  const nSel = countSelected(traits);
  return (
    <div className="grid gap-4 md:grid-cols-[240px_1fr]">
      {!mobile && (
        <aside
          aria-label="Trait filters"
          className="hidden self-start md:block md:sticky md:top-[calc(var(--testnet-bar-h)+var(--topbar-h)+12px)]"
        >
          <Eyebrow as="p" className="mb-2">
            Traits
          </Eyebrow>
          {filters}
        </aside>
      )}
      <div className="grid min-w-0 content-start gap-3">
        <div className="flex flex-wrap items-end gap-3">
          {mobile && (
            <Button
              variant="secondary"
              size="sm"
              icon={<SlidersHorizontal size={14} />}
              onClick={() => setFiltersOpen(true)}
            >
              Traits{nSel ? ` (${nSel})` : ''}
            </Button>
          )}
          <Switch
            label="Listed only"
            checked={listed}
            disabled={ranged}
            onChange={(v) => set({ listed: v ? 1 : undefined })}
          />
          <Select
            label="Sort"
            hideLabel
            options={SORTS}
            value={sort}
            onChange={(e) => set({ sort: e.target.value as NftItemSort })}
            wrapperClassName="w-full min-w-0 sm:w-56"
          />
          <PriceRange
            min={search.min}
            max={search.max}
            onCommit={(lo, hi) => set({ min: lo, max: hi })}
          />
          <div className="ml-auto flex items-center gap-2">
            <SegmentedControl
              label="View"
              size="sm"
              value={view}
              onChange={(v) => set({ view: v === 'table' ? 'table' : undefined })}
              options={[
                { value: 'grid', label: <LayoutGrid size={14} />, ariaLabel: 'Grid' },
                { value: 'table', label: <Rows3 size={14} />, ariaLabel: 'Table' },
              ]}
            />
            {view === 'grid' && (
              <SegmentedControl
                label="Card size"
                size="sm"
                value={size}
                onChange={(v) => set({ size: v === 'l' ? 'l' : undefined })}
                options={[
                  { value: 'm', label: 'M' },
                  { value: 'l', label: 'L' },
                ]}
              />
            )}
          </div>
        </div>
        <TraitChips selection={traits} onChange={setTraits} />
        <SweepBar c={c} me={me} traits={traits} min={min} max={max} />
        <p className="m-0 text-13 text-bone-dim" aria-live="polite">
          <span className="font-mono text-bone">
            {formatCount(items.length)}
            {hasMore ? '+' : ''}
          </span>{' '}
          {listed ? 'listed' : items.length === 1 && !hasMore ? 'item' : 'items'}
          {ranged &&
            ` · ${min !== null ? fmtDegen(min) : '0'}–${max !== null ? fmtDegen(max) : '∞'} ${DENOM.display}`}
        </p>
        {q.isError ? (
          <ErrorState onRetry={() => void q.refetch()} />
        ) : q.isLoading ? (
          <div className="grid grid-cols-2 gap-gap md:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} height={280} />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            phrase={listed ? 'No listings match.' : 'No items match.'}
            hint={nSel || ranged ? 'Loosen the filters.' : 'Nothing minted yet.'}
          />
        ) : view === 'table' ? (
          <DataTable
            label="Items"
            columns={columns}
            rows={items}
            rowKey={(it) => it.id}
            manualSort
            height={720}
            onEndReached={() => hasMore && !q.isFetchingNextPage && void q.loadMore()}
            onRowClick={(it) =>
              void navigate({ to: '/c/$addr/$id', params: { addr: c.address, id: it.id } })
            }
          />
        ) : (
          <VirtualGrid
            items={items}
            c={c}
            me={me}
            size={size}
            hasMore={hasMore}
            loadingMore={q.isFetchingNextPage}
            loadMore={() => void q.loadMore()}
          />
        )}
        {q.isFetchingNextPage && <Skeleton height={40} />}
      </div>
      <Sheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Traits"
        eyebrow="Filters"
      >
        {filters}
        <Button className="mt-3 w-full" onClick={() => setFiltersOpen(false)}>
          Show {formatCount(items.length)} items
        </Button>
      </Sheet>
    </div>
  );
}
