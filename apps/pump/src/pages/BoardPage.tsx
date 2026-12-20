/**
 * Board (P11 §1) in the MAW look (03 §11): a fluted-glass hero with the coin closest to graduation
 * in its ripple, then the tabs Trending / New / About to graduate / Graduated with filters (has
 * socials, min market cap, hide NSFW) and How it works. The list is window-virtualized by rows;
 * live stats arrive through the 250 ms batch store; new coins slide in on the New tab.
 */
import { DENOM } from '@degen/config';
import type { TokenWithStats } from '@degen/types';
import {
  Button,
  EmptyState,
  ErrorState,
  Eyebrow,
  Input,
  MawRipple,
  MonoValue,
  ProgressBar,
  Skeleton,
  SoundToggle,
  Switch,
  Tabs,
  TokenAvatar,
  cleanText,
  formatAmount,
  formatBps,
  formatCompact,
  sanitizeAmountTyping,
  useMediaQuery,
} from '@degen/ui';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { ArrowRight, SlidersHorizontal } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { LinkButton } from '../components/LinkButton';
import { PageHead } from '../components/PageHead';
import { TokenCard } from '../components/TokenCard';
import { useBoardList, useKing, type BoardTab } from '../hooks/useBoard';
import { useLaunchParams } from '../hooks/useChainParams';
import { graduationTarget } from '../lib/curve';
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

/** Rings that follow the coin picture's outline and fade outwards (the MAW ripple, 03 §11.3). */
const RINGS = [
  { k: 1, o: 0.9 },
  { k: 2, o: 0.62 },
  { k: 3, o: 0.4 },
  { k: 4, o: 0.22 },
] as const;

/**
 * The coin closest to graduation (the old "King of the Trench"): on its curve with the highest
 * progress among the coins that traded or launched in the last 6 hours. Shown inside its ripple
 * next to the hero copy; the brand ripple stands in while the board is empty.
 */
function LeadingCoin({ king }: { king: TokenWithStats | null }) {
  const wide = useMediaQuery('(min-width: 960px)');
  if (!king) {
    return (
      <div className="hidden justify-items-center lg:grid" aria-hidden>
        <MawRipple rings={9} className="w-[280px] text-bone" />
      </div>
    );
  }
  const symbol = cleanText(king.symbol, 12);
  const name = cleanText(king.name, 32) || symbol;
  const progress = king.stats.curve?.progressBps ?? 0;
  return (
    <section aria-label="Closest to graduation" className="pump-lead-coin">
      <div className="pump-rings" aria-hidden>
        {RINGS.map((ring) => (
          <span key={ring.k} style={{ '--k': ring.k, '--o': ring.o } as CSSProperties} />
        ))}
        <span className="pump-rings__img">
          <TokenAvatar
            src={king.image}
            seed={king.ta ?? king.symbol}
            alt=""
            size={wide ? 112 : 64}
          />
        </span>
      </div>
      <div className="pump-lead-coin__info">
        <Eyebrow>Closest to graduation</Eyebrow>
        <a
          href={king.ta ? `/t/${king.ta}` : undefined}
          className="flex min-w-0 max-w-full items-center gap-2 text-18 font-semibold tracking-tight text-bone no-underline hover:underline lg:text-22"
        >
          <span className="min-w-0 truncate">{name}</span>
          <span className="pump-ticker">${symbol}</span>
        </a>
        <span className="flex items-baseline gap-2 text-14 text-bone-dim">
          <span className="pump-label">Market cap</span>
          <MonoValue roll className="text-16 text-bone">
            {formatCompact(king.stats.mcapQuote)}
          </MonoValue>
          {DENOM.display}
        </span>
        <ProgressBar
          valueBps={progress}
          complete={king.stats.curve?.complete}
          label="{pct} to graduation"
          className="w-full max-w-[240px]"
        />
      </div>
    </section>
  );
}

function Hero({ king }: { king: TokenWithStats | null }) {
  const { params } = useLaunchParams();
  return (
    <section className="pump-hero" aria-labelledby="board-title">
      <span className="pump-flutes" aria-hidden />
      <div className="grid gap-4">
        <Eyebrow index="01">Launchpad</Eyebrow>
        <h1 id="board-title" className="pump-title">
          Launch a coin
          <span className="pump-title__soft pump-title__soft--break"> in one block</span>
        </h1>
        <p className="pump-lead">
          Picture, name, ticker. Your coin trades on a bonding curve from its first block and moves
          into a Swap pool when the curve sells out.
        </p>
        <div className="pump-hero__actions">
          <LinkButton
            href="/create"
            variant="primary"
            size="lg"
            iconEnd={<ArrowRight size={18} strokeWidth={1.75} aria-hidden />}
          >
            Launch coin
          </LinkButton>
          <LinkButton href="#how-it-works" size="lg">
            How it works
          </LinkButton>
        </div>
        {params && (
          <ul className="pump-hero__facts" aria-label="Launchpad fees">
            <li>
              Create fee <b>{formatAmount(params.createFee, DENOM.exponent)}</b> {DENOM.display}
            </li>
            <li>
              Trade fee <b>{formatBps(params.curve.tradeFeeBps)}</b>
            </li>
            <li>
              Creator share <b>{formatBps(params.curve.creatorShareBps)}</b> of fees
            </li>
          </ul>
        )}
      </div>
      <LeadingCoin king={king} />
    </section>
  );
}

function HowItWorks() {
  const { params } = useLaunchParams();
  const cap = params ? formatBps(params.curve.maxDevBuyBps ?? 0) : null;
  const target = params
    ? formatAmount(graduationTarget(params.curve), DENOM.exponent, { maxFrac: 0 })
    : null;
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="grid gap-gap scroll-mt-24">
      <PageHead as="h2" index="02" eyebrow="How it works" title="Three steps" soft="to a pool" />
      <ol className="pump-steps">
        <li className="pump-glass pump-step">
          <Eyebrow index="1">Launch</Eyebrow>
          <h3>One transaction</h3>
          <p>
            A picture, a name and a ticker create the coin and its curve. An optional first buy goes
            through the same curve and fee as everyone else
            {cap ? `, capped at ${cap} of the curve` : ''}.
          </p>
        </li>
        <li className="pump-glass pump-step">
          <Eyebrow index="2">Trade</Eyebrow>
          <h3>Price follows the curve</h3>
          <p>
            Every buy moves the price up the bonding curve and every sell moves it down. Quotes are
            the chain&apos;s own math, checked again right before you sign.
          </p>
        </li>
        <li className="pump-glass pump-step">
          <Eyebrow index="3">Graduate</Eyebrow>
          <h3>Liquidity moves to Swap</h3>
          <p>
            When the curve sells out
            {target ? ` (about ${target} ${DENOM.display} in it)` : ''}, its liquidity becomes a
            Swap pool and the pool shares are burned. Trading carries on in Swap and the Terminal.
          </p>
        </li>
      </ol>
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
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      if (mcapInput !== filters.minMcap) setFilters({ minMcap: mcapInput.replace(/\.$/, '') });
    }, 300);
    return () => clearTimeout(t);
  }, [mcapInput, filters.minMcap, setFilters]);

  const setTab = (next: BoardTab) =>
    void navigate({ search: next === 'trending' ? {} : { tab: next }, replace: true });

  const activeFilters =
    Number(filters.socials) + Number(filters.minMcap !== '') + Number(!filters.hideNsfw);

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
        phrase={
          tab === 'new'
            ? 'No coins yet.'
            : tab === 'migrated'
              ? 'No coin has graduated yet.'
              : tab === 'stretch'
                ? 'No coin is close yet.'
                : 'Quiet on the board.'
        }
        hint={
          activeFilters > 0
            ? 'Your filters hide every coin here. Reset them to see the whole board.'
            : tab === 'migrated'
              ? 'A coin graduates when its curve sells out.'
              : 'Launch a coin and it shows up here in seconds.'
        }
        action={
          activeFilters > 0 ? (
            <Button
              onClick={() => {
                setMcapInput('');
                setFilters({ socials: false, minMcap: '', hideNsfw: true });
              }}
            >
              Reset filters
            </Button>
          ) : (
            <LinkButton href="/create" variant="primary">
              Launch coin
            </LinkButton>
          )
        }
      />
    );
  } else {
    body = <BoardGrid tab={tab} tokens={list.tokens} loadMore={list.loadMore} />;
  }

  return (
    <div className="pump-page max-w-[1320px]">
      <Hero king={king} />

      <section aria-labelledby="coins-title" className="grid gap-gap">
        <h2 id="coins-title" className="sr-only">
          Coins
        </h2>
        <div className="pump-toolbar">
          <div className="pump-toolbar__tabs">
            <Tabs<BoardTab>
              label="Board"
              value={tab}
              onChange={setTab}
              items={TAB_ORDER.map((id) => ({ id, label: TAB_LABEL[id] }))}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={filtersOpen ? 'secondary' : 'ghost'}
              aria-expanded={filtersOpen}
              aria-controls="board-filters"
              icon={<SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden />}
              onClick={() => setFiltersOpen((o) => !o)}
            >
              Filters{activeFilters > 0 ? ` · ${activeFilters}` : ''}
            </Button>
            <SoundToggle />
          </div>
        </div>
        {filtersOpen && (
          <div
            id="board-filters"
            className="pump-glass flex flex-wrap items-center gap-x-5 gap-y-3 p-4"
          >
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
              label="Min market cap"
              hideLabel
              placeholder="Min market cap"
              inputMode="decimal"
              mono
              value={mcapInput}
              onChange={(e) => setMcapInput(sanitizeAmountTyping(e.target.value, 2))}
              suffix={<span className="text-12 text-bone-faint">{DENOM.display}</span>}
              wrapperClassName="w-full sm:w-[220px]"
            />
            {activeFilters > 0 && (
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
        )}
        {body}
      </section>

      <HowItWorks />
    </div>
  );
}
