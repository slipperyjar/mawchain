/**
 * Board (P11 §1): King of the Trench on top, then the tabs Trending / New / About to graduate /
 * Graduated with filters (has socials, min mcap, hide NSFW). The list is window-virtualized by
 * rows; live stats arrive through the 250 ms batch store; new coins slide in on the New tab.
 */
import { DENOM } from '@degen/config';
import type { TokenWithStats } from '@degen/types';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Skeleton,
  SoundToggle,
  StencilLabel,
  Switch,
  Tabs,
  TopoBackground,
  sanitizeAmountTyping,
} from '@degen/ui';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LinkButton } from '../components/LinkButton';
import { TokenCard } from '../components/TokenCard';
import { useBoardList, useKing, type BoardTab } from '../hooks/useBoard';
import { useSettings } from '../state/settings';

const TAB_LABEL: Record<BoardTab, string> = {
  trending: 'Trending',
  new: 'New',
  stretch: 'About to graduate',
  migrated: 'Graduated',
};
const TAB_ORDER: BoardTab[] = ['trending', 'new', 'stretch', 'migrated'];
const ROW_ESTIMATE = 196;
const FRESH_MS = 1_000;

/** Card columns for a list width (mobile first: one column under 680 px). */
export function columnsFor(width: number): number {
  if (width >= 1100) return 3;
  if (width >= 680) return 2;
  return 1;
}

function useColumns(ref: React.RefObject<HTMLElement | null>): number {
  const [cols, setCols] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setCols(columnsFor(el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return cols;
}

/** Coins first seen after the list loaded (they get the slide-in), reset per tab. */
function useFreshSet(tab: BoardTab, tokens: readonly TokenWithStats[]): ReadonlySet<string> {
  const firstSeen = useRef(new Map<string, number>());
  const loaded = useRef(false);
  const tabRef = useRef(tab);
  if (tabRef.current !== tab) {
    tabRef.current = tab;
    firstSeen.current = new Map();
    loaded.current = false;
  }
  const now = Date.now();
  for (const t of tokens) {
    if (t.ta && !firstSeen.current.has(t.ta)) firstSeen.current.set(t.ta, loaded.current ? now : 0);
  }
  if (tokens.length > 0) loaded.current = true;
  return useMemo(() => {
    const out = new Set<string>();
    for (const [ta, at] of firstSeen.current) if (at > now - FRESH_MS) out.add(ta);
    return out;
    // `now` changes every render; the set follows the token list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokens]);
}

function KingOfTheTrench({ king }: { king: TokenWithStats }) {
  return (
    <section
      aria-label="King of the Trench"
      className="notch relative overflow-hidden border border-line-strong bg-mud-900"
    >
      <TopoBackground seed={king.ta ?? 'king'} glow={{ x: 82, y: 28 }} />
      <div className="relative grid gap-3 p-card md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StencilLabel tone="chem" dot>
            KING OF THE TRENCH
          </StencilLabel>
          <span className="mark">Highest progress · last 6h</span>
        </div>
        <TokenCard token={king} size="lg" sound />
      </div>
    </section>
  );
}

function BoardGrid({
  tab,
  tokens,
  loadMore,
}: {
  tab: BoardTab;
  tokens: TokenWithStats[];
  loadMore?: () => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const cols = useColumns(listRef);
  const rows = Math.ceil(tokens.length / cols);
  const fresh = useFreshSet(tab, tokens);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    setMargin(listRef.current ? listRef.current.getBoundingClientRect().top + window.scrollY : 0);
  }, [cols]);
  const virtualizer = useWindowVirtualizer({
    count: rows,
    estimateSize: () => ROW_ESTIMATE,
    overscan: 4,
    scrollMargin: margin,
  });
  const items = virtualizer.getVirtualItems();
  const last = items[items.length - 1];
  useEffect(() => {
    if (loadMore && last && last.index >= rows - 2) loadMore();
  }, [loadMore, last, rows]);

  return (
    <div ref={listRef} className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
      {items.map((row) => (
        <div
          key={row.key}
          data-index={row.index}
          ref={virtualizer.measureElement}
          className="absolute left-0 top-0 grid w-full gap-gap pb-gap"
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            transform: `translateY(${row.start - virtualizer.options.scrollMargin}px)`,
          }}
        >
          {tokens.slice(row.index * cols, row.index * cols + cols).map((t) => (
            <TokenCard key={t.ta ?? t.denom} token={t} fresh={t.ta !== null && fresh.has(t.ta)} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function BoardPage() {
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });
  const tab: BoardTab = search.tab ?? 'trending';
  const { filters, setFilters, reportedNsfw } = useSettings();
  const reported = useMemo(() => new Set(reportedNsfw), [reportedNsfw]);
  const list = useBoardList(tab, filters, reported);
  const { king } = useKing(filters, reported);
  const [mcapInput, setMcapInput] = useState(filters.minMcap);

  useEffect(() => {
    const t = setTimeout(() => {
      if (mcapInput !== filters.minMcap) setFilters({ minMcap: mcapInput.replace(/\.$/, '') });
    }, 300);
    return () => clearTimeout(t);
  }, [mcapInput, filters.minMcap, setFilters]);

  const setTab = (next: BoardTab) =>
    void navigate({ search: next === 'trending' ? {} : { tab: next }, replace: true });

  let body;
  if (list.isLoading) {
    body = (
      <div className="grid gap-gap md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={ROW_ESTIMATE - 16} />
        ))}
      </div>
    );
  } else if (list.error) {
    body = <ErrorState message={list.error.message} onRetry={list.refetch} />;
  } else if (list.tokens.length === 0) {
    body = (
      <EmptyState
        seed={tab}
        phrase={tab === 'new' ? 'Nothing deployed yet.' : undefined}
        hint={
          tab === 'migrated'
            ? 'No coin has graduated yet. Push one over the line.'
            : 'Deploy a coin and it shows up here in seconds.'
        }
        action={
          <LinkButton href="/create" variant="primary">
            Deploy coin
          </LinkButton>
        }
      />
    );
  } else {
    body = <BoardGrid tab={tab} tokens={list.tokens} loadMore={list.loadMore} />;
  }

  return (
    <div className="mx-auto grid w-full max-w-[1320px] gap-gap-lg px-4 py-5 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <StencilLabel tone="faint">UNIT-11 · LAUNCHPAD</StencilLabel>
          <h1 className="m-0 font-display text-28 uppercase text-bone md:text-36">The board</h1>
        </div>
        <LinkButton href="/create" variant="primary" size="lg">
          Deploy coin
        </LinkButton>
      </div>

      {king && <KingOfTheTrench king={king} />}

      <section aria-label="Coins" className="grid gap-gap">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs<BoardTab>
            label="Board"
            value={tab}
            onChange={setTab}
            items={TAB_ORDER.map((id) => ({ id, label: TAB_LABEL[id] }))}
            className="max-w-full overflow-x-auto"
          />
          <SoundToggle />
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Switch
            checked={filters.socials}
            onChange={(socials) => setFilters({ socials })}
            label="Has socials"
          />
          <Switch
            checked={filters.hideNsfw}
            onChange={(hideNsfw) => setFilters({ hideNsfw })}
            label="Hide NSFW reports"
          />
          <Input
            label="Min mcap"
            hideLabel
            placeholder="Min mcap"
            inputMode="decimal"
            mono
            value={mcapInput}
            onChange={(e) => setMcapInput(sanitizeAmountTyping(e.target.value, 2))}
            suffix={<span className="text-12 text-bone-faint">{DENOM.display}</span>}
            wrapperClassName="w-[180px]"
          />
          {(filters.socials || filters.minMcap || !filters.hideNsfw) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setMcapInput('');
                setFilters({ socials: false, minMcap: '', hideNsfw: true });
              }}
            >
              Reset filters
            </Button>
          )}
        </div>
        {body}
      </section>
    </div>
  );
}
