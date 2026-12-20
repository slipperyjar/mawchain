/**
 * Shared body of every token list page: window tabs, filters, table/cards switch, live stats for
 * the rows on screen, URL-backed sort and filters.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { LayoutList, SlidersHorizontal, Table2 } from 'lucide-react';
import type { TokenStats, TokenWithStats, Window } from '@degen/types';
import { Button, IconButton, SegmentedControl, Select, StencilLabel, useIsMobile } from '@degen/ui';
import { mergeLive, useLiveStats, type MergeCache } from '../data/live';
import {
  FILTER_PARAM_KEYS,
  activeFilterCount,
  applyFilters,
  filtersFromParams,
  filtersToParams,
  isEmptyFilters,
  type Filters,
} from '../lib/filters';
import { loadLastFilters, loadPresets, saveLastFilters, type FilterPreset } from '../lib/presets';
import {
  DESC_FIRST,
  SORT_COLUMNS,
  sortFromParam,
  sortRows,
  sortToParam,
  type SortColumn,
  type SortState,
} from '../lib/sort';
import { readJson, writeJson } from '../lib/storage';
import { FilterSheet } from './FilterSheet';
import { TokenCards } from './TokenCards';
import { TokenTable, WINDOW_LABEL, type AgeColumn } from './TokenTable';

export const WINDOWS: readonly Window[] = ['m5', 'h1', 'h6', 'h24'];
const NO_HIDE: readonly SortColumn[] = [];
const HIDE_RANK: readonly SortColumn[] = ['rank'];

export function isWindow(v: unknown): v is Window {
  return typeof v === 'string' && (WINDOWS as readonly string[]).includes(v);
}

type View = 'table' | 'cards';
const VIEW_KEY = 'view';

function useView(): [View, (v: View) => void] {
  const mobile = useIsMobile();
  const [saved, setSaved] = useState<View | null>(() =>
    readJson<View | null>(
      VIEW_KEY,
      null,
      (v): v is View | null => v === 'table' || v === 'cards' || v === null,
    ),
  );
  const view: View = saved ?? (mobile ? 'cards' : 'table');
  return [
    view,
    (v) => {
      setSaved(v);
      writeJson(VIEW_KEY, v);
    },
  ];
}

/** Window, sort and filters in the URL; filters fall back to the last used set. */
export function useListState(opts: {
  defaultWindow?: Window;
  defaultSort?: SortState | null;
  filters?: boolean;
}) {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const w: Window = isWindow(search.w) ? search.w : (opts.defaultWindow ?? 'h1');
  const sort = 'sort' in search ? sortFromParam(search.sort) : (opts.defaultSort ?? null);
  const urlHasFilters = FILTER_PARAM_KEYS.some((k) => k in search);
  const filters = useMemo(() => filtersFromParams(search), [search]);

  const update = useCallback(
    (patch: (prev: Record<string, unknown>) => Record<string, unknown>) =>
      void navigate({ to: '.', search: patch as never, replace: true }),
    [navigate],
  );

  // first visit without filter params: restore the last used filters (once per mount)
  const restored = useRef(false);
  useEffect(() => {
    if (!opts.filters || restored.current) return;
    restored.current = true;
    if (urlHasFilters) return;
    const last = loadLastFilters();
    if (last && !isEmptyFilters(last)) update((prev) => ({ ...prev, ...filtersToParams(last) }));
  }, [opts.filters, urlHasFilters, update]);

  return {
    window: w,
    sort,
    filters,
    setWindow: (next: Window) => update((prev) => ({ ...prev, w: next })),
    setSort: (s: SortState | null) =>
      update((prev) => ({ ...prev, sort: s ? sortToParam(s) : '' })),
    setFilters: (f: Filters) => {
      saveLastFilters(f);
      update((prev) => {
        const rest = Object.fromEntries(
          Object.entries(prev).filter(([k]) => !FILTER_PARAM_KEYS.includes(k)),
        );
        return { ...rest, ...filtersToParams(f) };
      });
    },
  };
}

const SORT_LABEL: Record<SortColumn, string> = {
  rank: 'Rank',
  token: 'Symbol',
  price: 'Price',
  age: 'Age',
  txns: 'Txns',
  volume: 'Volume',
  makers: 'Makers',
  m5: 'Change 5m',
  h1: 'Change 1h',
  h6: 'Change 6h',
  h24: 'Change 24h',
  liquidity: 'Liquidity',
  mcap: 'Market cap',
  status: 'Status',
};

export interface TokenListViewProps {
  label: string;
  rows: TokenWithStats[];
  loading: boolean;
  error: unknown;
  onRetry?: () => void;
  /** server order rank; null hides the rank column */
  ranked?: boolean;
  defaultWindow?: Window;
  defaultSort?: SortState | null;
  /** show the window tabs (ranking window) */
  windowTabs?: boolean;
  windowTitle?: string;
  filters?: boolean;
  empty?: ReactNode;
  onEndReached?: () => void;
  toolbarStart?: ReactNode;
  height?: number | string;
  ageColumn?: AgeColumn;
}

export function TokenListView({
  label,
  rows,
  loading,
  error,
  onRetry,
  ranked = true,
  defaultWindow,
  defaultSort = null,
  windowTabs = true,
  windowTitle = 'Trending',
  filters: withFilters = true,
  empty,
  onEndReached,
  toolbarStart,
  height,
  ageColumn,
}: TokenListViewProps) {
  const st = useListState({ defaultWindow, defaultSort, filters: withFilters });
  const [view, setView] = useView();
  const [sheet, setSheet] = useState(false);
  const [presets, setPresets] = useState<FilterPreset[]>(loadPresets);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const rank = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((t, i) => m.set(t.ta ?? t.denom, i + 1));
    return m;
  }, [rows]);
  const rankOf = useCallback((t: TokenWithStats) => rank.get(t.ta ?? t.denom) ?? 0, [rank]);

  const base = useMemo(() => {
    const m = new Map<string, TokenStats>();
    for (const t of rows) if (t.ta) m.set(t.ta, t.stats);
    return m;
  }, [rows]);
  const baseOf = useCallback((ta: string) => base.get(ta), [base]);
  const [visible, setVisible] = useState<string[]>([]);
  const { live, flash, prune } = useLiveStats(visible, baseOf);
  useEffect(() => prune(rows), [rows, prune]);

  const mergeCache = useRef<MergeCache>(new Map());
  const merged = useMemo(() => mergeLive(rows, live, mergeCache.current), [rows, live]);
  const filtered = useMemo(
    () => (withFilters ? applyFilters(merged, st.filters, st.window, now) : merged),
    [merged, st.filters, st.window, now, withFilters],
  );
  const cardsRows = useMemo(
    () => (view === 'cards' ? sortRows(filtered, st.sort, st.window, rankOf) : filtered),
    [view, filtered, st.sort, st.window, rankOf],
  );

  const active = activeFilterCount(st.filters);
  const errorText = error
    ? error instanceof Error
      ? error.message
      : 'Failed to load tokens'
    : null;
  const emptyNode =
    empty ??
    (active > 0 ? (
      <div className="grid justify-items-center gap-2 py-6">
        <p className="text-14 text-bone-dim">No token matches these filters.</p>
        <Button size="sm" variant="secondary" onClick={() => st.setFilters(filtersFromParams({}))}>
          Clear filters
        </Button>
      </div>
    ) : undefined);

  const sortValue = st.sort ? `${st.sort.id}:${st.sort.dir}` : '';
  return (
    <section className="grid gap-gap" aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {toolbarStart}
          {windowTabs && (
            <SegmentedControl<Window>
              label={`${windowTitle} window`}
              size="sm"
              value={st.window}
              onChange={st.setWindow}
              options={WINDOWS.map((w) => ({ value: w, label: WINDOW_LABEL[w] }))}
            />
          )}
          {withFilters && (
            <Button
              size="sm"
              variant={active > 0 ? 'primary' : 'secondary'}
              icon={<SlidersHorizontal size={14} strokeWidth={1.5} />}
              onClick={() => setSheet(true)}
            >
              Filters{active > 0 ? ` · ${active}` : ''}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {view === 'cards' && (
            <Select
              label="Sort"
              hideLabel
              value={sortValue}
              onChange={(e) => st.setSort(sortFromParam(e.target.value))}
              placeholder={ranked ? 'Sort: rank' : 'Sort: default'}
              options={SORT_COLUMNS.filter((c) => c !== 'rank' || ranked).map((c) => {
                const dir = DESC_FIRST.has(c) ? 'desc' : 'asc';
                return { value: `${c}:${dir}`, label: `Sort: ${SORT_LABEL[c]}` };
              })}
            />
          )}
          <IconButton
            size="sm"
            label="Table view"
            pressed={view === 'table'}
            onClick={() => setView('table')}
          >
            <Table2 size={16} strokeWidth={1.5} />
          </IconButton>
          <IconButton
            size="sm"
            label="Compact cards"
            pressed={view === 'cards'}
            onClick={() => setView('cards')}
          >
            <LayoutList size={16} strokeWidth={1.5} />
          </IconButton>
          <StencilLabel tone="chem" dot>
            LIVE
          </StencilLabel>
        </div>
      </div>

      {view === 'table' ? (
        <TokenTable
          label={label}
          rows={loading && rows.length === 0 ? null : filtered}
          window={st.window}
          rankOf={rankOf}
          sort={st.sort}
          onSortChange={st.setSort}
          loading={loading}
          error={errorText}
          onRetry={onRetry}
          empty={emptyNode}
          flashRows={flash}
          onVisibleKeysChange={setVisible}
          onEndReached={onEndReached}
          height={height}
          hide={ranked ? NO_HIDE : HIDE_RANK}
          ageColumn={ageColumn}
        />
      ) : (
        <TokenCards
          label={label}
          rows={loading && rows.length === 0 ? null : cardsRows}
          window={st.window}
          rankOf={ranked ? rankOf : null}
          loading={loading}
          error={errorText}
          onRetry={onRetry}
          empty={emptyNode}
          flashRows={flash}
          onVisibleKeysChange={setVisible}
          onEndReached={onEndReached}
          height={height}
        />
      )}

      {withFilters && (
        <FilterSheet
          open={sheet}
          onClose={() => setSheet(false)}
          value={st.filters}
          window={st.window}
          onApply={st.setFilters}
          presets={presets}
          onPresetsChange={setPresets}
        />
      )}
    </section>
  );
}
