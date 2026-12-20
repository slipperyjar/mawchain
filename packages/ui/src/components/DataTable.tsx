import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { useFlashKeys } from '../hooks/useFlashKeys';
import { useIsMobile } from '../hooks/useMediaQuery';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { cn } from '../lib/cn';
import { MOTION } from '../tokens';
import { EmptyState, ErrorState, Skeleton } from './feedback';

export type SortDir = 'asc' | 'desc';
export interface SortState {
  id: string;
  dir: SortDir;
}

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T, index: number) => ReactNode;
  /** CSS grid track, e.g. `120px`, `minmax(160px, 2fr)`; default `minmax(96px, 1fr)` */
  width?: string;
  align?: 'left' | 'right' | 'center';
  /** comparator; enables sorting on this column */
  sort?: (a: T, b: T) => number;
  /** first click sorts descending (numbers: volume, mcap) */
  sortDescFirst?: boolean;
  /** drop the column below 768px */
  hideOnMobile?: boolean;
}

export interface DataTableProps<T> {
  columns: Array<Column<T>>;
  rows: T[] | null | undefined;
  rowKey: (row: T) => string;
  /** accessible name of the grid */
  label: string;
  loading?: boolean;
  error?: ReactNode;
  onRetry?: () => void;
  /** empty state; default: phrase from the bank */
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  /** controlled sorting */
  sort?: SortState | null;
  defaultSort?: SortState | null;
  onSortChange?: (s: SortState | null) => void;
  /** rows arrive sorted from the server: do not sort locally */
  manualSort?: boolean;
  /** max height of the scroll area (virtualized); default 560px */
  height?: number | string;
  /** flash newly appeared rows (03 §5); tone from `rowTone` */
  flash?: boolean;
  rowTone?: (row: T) => 'up' | 'down' | 'chem' | undefined;
  /** called when the user scrolls near the end */
  onEndReached?: () => void;
  /** override the measured row height (px) */
  rowHeight?: number;
  /**
   * rows to flash right now, by row key (live updates such as a trade on a listed token, 03 §5);
   * remove a key after `MOTION.flash` ms so the next update can flash it again
   */
  flashRows?: ReadonlyMap<string, 'up' | 'down' | 'chem'>;
  /** rows glide to their new position (`--dur-panel`) when the order changes; off with reduced motion */
  animateReorder?: boolean;
  /** keys of the rows currently rendered (visible window plus overscan), e.g. to subscribe to live data */
  onVisibleKeysChange?: (keys: string[]) => void;
  className?: string;
}

const SKELETON_ROWS = 6;

function readRowHeight(el: HTMLElement | null, fallback = 48): number {
  if (!el || typeof getComputedStyle === 'undefined') return fallback;
  const v = Number.parseFloat(getComputedStyle(el).getPropertyValue('--row-h'));
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * Virtualized data grid (TanStack Virtual): sticky header, sorting, first column pinned while
 * scrolling sideways, keyboard row navigation, row flash for new items, density from tokens.
 */
export function DataTable<T>({
  columns: allColumns,
  rows,
  rowKey,
  label,
  loading,
  error,
  onRetry,
  empty,
  onRowClick,
  sort: sortProp,
  defaultSort = null,
  onSortChange,
  manualSort,
  height = 560,
  flash = true,
  rowTone,
  onEndReached,
  rowHeight: rowHeightProp,
  flashRows,
  animateReorder,
  onVisibleKeysChange,
  className,
}: DataTableProps<T>) {
  const isMobile = useIsMobile();
  const reduce = useReducedMotion();
  const columns = useMemo(
    () => (isMobile ? allColumns.filter((c) => !c.hideOnMobile) : allColumns),
    [allColumns, isMobile],
  );
  const [innerSort, setInnerSort] = useState<SortState | null>(defaultSort);
  const sort = sortProp !== undefined ? sortProp : innerSort;
  const setSort = (s: SortState | null) => {
    if (sortProp === undefined) setInnerSort(s);
    onSortChange?.(s);
  };

  const sorted = useMemo(() => {
    if (!rows) return [];
    if (manualSort || !sort) return rows;
    const col = allColumns.find((c) => c.id === sort.id);
    if (!col?.sort) return rows;
    const cmp = col.sort;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return rows
      .map((r, i) => [r, i] as const)
      .sort((a, b) => cmp(a[0], b[0]) * dir || a[1] - b[1])
      .map(([r]) => r);
  }, [rows, sort, manualSort, allColumns]);

  const keys = useMemo(() => sorted.map(rowKey), [sorted, rowKey]);
  const fresh = useFlashKeys(keys, MOTION.flash, !flash || reduce);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState(rowHeightProp ?? 48);
  useLayoutEffect(() => {
    if (rowHeightProp) return;
    const measure = () => setRowHeight(readRowHeight(scrollRef.current));
    measure();
    window.addEventListener('resize', measure);
    const mo = new MutationObserver(measure);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-density'] });
    return () => {
      window.removeEventListener('resize', measure);
      mo.disconnect();
    };
  }, [rowHeightProp]);

  const virtualizer = useVirtualizer({
    count: sorted.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 8,
  });
  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, virtualizer]);

  const items = virtualizer.getVirtualItems();
  const lastIndex = items[items.length - 1]?.index ?? -1;
  const firstIndex = items[0]?.index ?? -1;

  const visibleRef = useRef(onVisibleKeysChange);
  visibleRef.current = onVisibleKeysChange;
  const lastVisible = useRef('');
  useEffect(() => {
    if (!visibleRef.current) return;
    const visible = firstIndex < 0 ? [] : keys.slice(firstIndex, lastIndex + 1);
    const sig = visible.join('|');
    if (sig === lastVisible.current) return;
    lastVisible.current = sig;
    visibleRef.current(visible);
  }, [firstIndex, lastIndex, keys]);
  const endFor = useRef(-1);
  useEffect(() => {
    if (!onEndReached || sorted.length === 0) return;
    if (lastIndex >= sorted.length - 5 && endFor.current !== sorted.length) {
      endFor.current = sorted.length;
      onEndReached();
    }
  }, [lastIndex, sorted.length, onEndReached]);

  // Keyboard navigation over rows (roving tabindex).
  const [active, setActive] = useState(0);
  const pendingFocus = useRef<number | null>(null);
  const rowRefs = useRef(new Map<number, HTMLDivElement>());
  useEffect(() => {
    if (pendingFocus.current === null) return;
    const el = rowRefs.current.get(pendingFocus.current);
    if (el) {
      el.focus({ preventScroll: true });
      pendingFocus.current = null;
    }
  });
  const moveTo = useCallback(
    (i: number) => {
      const next = Math.max(0, Math.min(sorted.length - 1, i));
      setActive(next);
      pendingFocus.current = next;
      virtualizer.scrollToIndex(next, { align: 'auto' });
    },
    [sorted.length, virtualizer],
  );
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, index: number, row: T) => {
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 400) / rowHeight) - 1);
    if (e.key === 'ArrowDown') moveTo(index + 1);
    else if (e.key === 'ArrowUp') moveTo(index - 1);
    else if (e.key === 'PageDown') moveTo(index + page);
    else if (e.key === 'PageUp') moveTo(index - page);
    else if (e.key === 'Home') moveTo(0);
    else if (e.key === 'End') moveTo(sorted.length - 1);
    else if ((e.key === 'Enter' || e.key === ' ') && onRowClick) onRowClick(row);
    else return;
    e.preventDefault();
  };

  // Rows read the latest handlers through a ref, so a live update re-renders only the rows whose
  // data, position or tone changed (500 rows with streaming stats stay at frame rate, P12 §5).
  const latest: RowHandlers<T> = {
    onRowClick,
    onKeyDown,
    setActive,
    setRef: (index, el) => {
      if (el) rowRefs.current.set(index, el);
      else rowRefs.current.delete(index);
    },
  };
  const handlers = useRef(latest);
  handlers.current = latest;

  const template = columns.map((c) => c.width ?? 'minmax(96px, 1fr)').join(' ');
  const gridStyle = useMemo(() => ({ gridTemplateColumns: template }) as CSSProperties, [template]);

  const header = (
    <div className="dg-table__head" role="row" aria-rowindex={1} style={gridStyle}>
      {columns.map((c) => {
        const dir = sort?.id === c.id ? sort.dir : null;
        const ariaSort =
          dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : c.sort ? 'none' : undefined;
        return (
          <div
            key={c.id}
            role="columnheader"
            aria-sort={ariaSort}
            className={cn('dg-table__th', c.align && `dg-align--${c.align}`)}
          >
            {c.sort ? (
              <button
                type="button"
                className={cn('dg-table__sort', dir && 'dg-table__sort--active')}
                onClick={() => {
                  const first: SortDir = c.sortDescFirst ? 'desc' : 'asc';
                  if (!dir) setSort({ id: c.id, dir: first });
                  else if (dir === first)
                    setSort({ id: c.id, dir: first === 'asc' ? 'desc' : 'asc' });
                  else setSort(null);
                }}
              >
                <span>{c.header}</span>
                {dir === 'asc' ? (
                  <ArrowUp size={12} strokeWidth={2} aria-hidden />
                ) : dir === 'desc' ? (
                  <ArrowDown size={12} strokeWidth={2} aria-hidden />
                ) : (
                  <ArrowUpDown
                    size={12}
                    strokeWidth={1.5}
                    aria-hidden
                    className="dg-table__sort-idle"
                  />
                )}
              </button>
            ) : (
              c.header
            )}
          </div>
        );
      })}
    </div>
  );

  let body: ReactNode = null;
  let state: ReactNode = null;
  // Non-data states sit in a full-width cell so the grid keeps valid row/cell ownership.
  // They render beside the column-wide inner box, so on a narrow screen they span the
  // visible frame instead of the full column width and the phrase is never clipped.
  const stateRow = (content: ReactNode) => (
    <div role="row" aria-rowindex={2} className="dg-table__state">
      <div role="gridcell" aria-colspan={columns.length}>
        {content}
      </div>
    </div>
  );
  if (error) {
    state = stateRow(<ErrorState compact message={error} onRetry={onRetry} />);
  } else if (loading && sorted.length === 0) {
    body = (
      <div>
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div
            key={i}
            className="dg-table__row dg-table__row--static"
            style={gridStyle}
            aria-hidden
          >
            {columns.map((c) => (
              <div key={c.id} className={cn('dg-table__td', c.align && `dg-align--${c.align}`)}>
                <Skeleton width={c.align === 'right' ? '60%' : '80%'} height={10} />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  } else if (sorted.length === 0) {
    state = stateRow(empty ?? <EmptyState compact seed={label} />);
  } else {
    body = (
      <div className="dg-table__rows" style={{ height: virtualizer.getTotalSize() }}>
        {items.map((vi) => {
          const row = sorted[vi.index];
          const key = keys[vi.index];
          if (row === undefined || key === undefined) return null;
          const tone = fresh.has(key)
            ? (rowTone?.(row) ?? 'chem')
            : reduce
              ? null
              : (flashRows?.get(key) ?? null);
          return (
            <TableRow<T>
              key={key}
              row={row}
              index={vi.index}
              start={vi.start}
              height={rowHeight}
              columns={columns}
              gridStyle={gridStyle}
              tone={tone}
              focusable={vi.index === active}
              clickable={Boolean(onRowClick)}
              handlers={handlers}
            />
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={cn('dg-table', animateReorder && !reduce && 'dg-table--reorder', className)}
      role="grid"
      aria-label={label}
      aria-rowcount={sorted.length > 0 ? sorted.length + 1 : -1}
      aria-busy={loading || undefined}
    >
      {/* without data rows nothing scrolls: state content never becomes an unfocusable scroll region */}
      <div
        ref={scrollRef}
        className="dg-table__scroll"
        style={sorted.length > 0 ? { maxHeight: height } : { overflow: 'hidden' }}
      >
        <div className="dg-table__inner">
          {header}
          {body}
        </div>
        {state}
      </div>
    </div>
  );
}

interface RowHandlers<T> {
  onRowClick: ((row: T) => void) | undefined;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>, index: number, row: T) => void;
  setActive: (index: number) => void;
  setRef: (index: number, el: HTMLDivElement | null) => void;
}

interface TableRowProps<T> {
  row: T;
  index: number;
  start: number;
  height: number;
  columns: Array<Column<T>>;
  gridStyle: CSSProperties;
  tone: string | null;
  focusable: boolean;
  clickable: boolean;
  handlers: MutableRefObject<RowHandlers<T>>;
}

function TableRowImpl<T>({
  row,
  index,
  start,
  height,
  columns,
  gridStyle,
  tone,
  focusable,
  clickable,
  handlers,
}: TableRowProps<T>) {
  return (
    <div
      ref={(el) => handlers.current.setRef(index, el)}
      role="row"
      aria-rowindex={index + 2}
      tabIndex={focusable ? 0 : -1}
      className={cn(
        'dg-table__row',
        clickable && 'dg-table__row--click',
        tone && `dg-flash--${tone}`,
      )}
      style={{ ...gridStyle, height, transform: `translateY(${start}px)` }}
      onClick={clickable ? () => handlers.current.onRowClick?.(row) : undefined}
      onFocus={() => handlers.current.setActive(index)}
      onKeyDown={(e) => handlers.current.onKeyDown(e, index, row)}
    >
      {columns.map((c) => (
        <div
          key={c.id}
          role="gridcell"
          className={cn('dg-table__td', c.align && `dg-align--${c.align}`)}
        >
          {c.cell(row, index)}
        </div>
      ))}
    </div>
  );
}

/**
 * One data row. Memoized on its props: cells re-render when the row object, its index or position,
 * the columns or the flash tone change. Columns must therefore be memoized with every value their
 * cells read (an inline columns array still works, it just re-renders every row).
 */
const TableRow = memo(TableRowImpl) as typeof TableRowImpl;
