/**
 * The main token grid (P12 §1): #, token, price, age, txns, volume, makers, 5m/1h/6h/24h, liquidity,
 * mcap, status. Dense rows, virtualized, live rows flash, reorders glide (180 ms), the token column
 * stays pinned on mobile while the rest scrolls inside the table.
 */
import { useMemo, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Star } from 'lucide-react';
import type { TokenWithStats, Window } from '@degen/types';
import {
  Badge,
  Change,
  Compact,
  DataTable,
  IconButton,
  Price,
  ProgressBar,
  TimeAgo,
  TokenLabel,
  Tooltip,
  type Column,
} from '@degen/ui';
import { comparator, DESC_FIRST, type SortColumn, type SortState } from '../lib/sort';
import { useWatchlist } from '../lib/watchlist';

export const WINDOW_LABEL: Record<Window, string> = { m5: '5m', h1: '1h', h6: '6h', h24: '24h' };

export function tokenPath(ta: string): string {
  return `/t/${encodeURIComponent(ta)}`;
}

export function WatchStar({ ta, symbol }: { ta: string; symbol: string }) {
  const on = useWatchlist((s) => s.tas.includes(ta));
  const toggle = useWatchlist((s) => s.toggle);
  return (
    <IconButton
      size="sm"
      label={on ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
      pressed={on}
      onClick={(e) => {
        e.stopPropagation();
        toggle(ta);
      }}
      className={on ? 'text-chem' : 'text-bone-faint'}
    >
      <Star size={14} strokeWidth={1.5} fill={on ? 'currentColor' : 'none'} />
    </IconButton>
  );
}

export function StatusCell({ t }: { t: TokenWithStats }) {
  if (t.status === 'curve') {
    return <ProgressBar size="sm" valueBps={t.stats.curve?.progressBps ?? 0} label="{pct}" />;
  }
  if (t.status === 'graduated') return <Badge kind="GRADUATED" />;
  if (t.status === 'amm') return <Badge tone="olive">POOL</Badge>;
  return <span className="mark">—</span>;
}

function Txns({ t, w }: { t: TokenWithStats; w: Window }) {
  const x = t.stats.txns[w];
  return (
    <Tooltip
      content={
        <span className="font-mono tabular">
          <span className="text-up">{x.buys} buys</span> ·{' '}
          <span className="text-down">{x.sells} sells</span>
        </span>
      }
    >
      <span className="font-mono tabular">
        <Compact value={x.buys + x.sells} />
      </span>
    </Tooltip>
  );
}

export interface TokenTableProps {
  rows: TokenWithStats[] | null;
  window: Window;
  /** 1-based server position (trending rank) */
  rankOf: (t: TokenWithStats) => number;
  sort: SortState | null;
  onSortChange: (s: SortState | null) => void;
  label: string;
  loading?: boolean;
  error?: ReactNode;
  onRetry?: () => void;
  empty?: ReactNode;
  flashRows?: ReadonlyMap<string, 'up' | 'down'>;
  onVisibleKeysChange?: (keys: string[]) => void;
  onEndReached?: () => void;
  height?: number | string;
  /** columns to leave out (e.g. `rank` on lists without a ranking) */
  hide?: readonly SortColumn[];
  /** repurpose the age column (e.g. time since graduation) */
  ageColumn?: AgeColumn;
}

export interface AgeColumn {
  header: string;
  ts: (t: TokenWithStats) => number;
}

export function rowKey(t: TokenWithStats): string {
  return t.ta ?? t.denom;
}

export function useTokenColumns(
  w: Window,
  rankOf: (t: TokenWithStats) => number,
  hide: readonly SortColumn[] = [],
  ageColumn?: AgeColumn,
): Array<Column<TokenWithStats>> {
  return useMemo(() => {
    const sortOf = (id: SortColumn) => comparator(id, w, rankOf);
    const ageTs = ageColumn?.ts ?? ((t: TokenWithStats) => t.createdAt);
    const all: Array<Column<TokenWithStats> & { id: SortColumn }> = [
      {
        id: 'rank',
        header: '#',
        width: '44px',
        align: 'right',
        hideOnMobile: true,
        sort: sortOf('rank'),
        cell: (t) => <span className="mark">{rankOf(t)}</span>,
      },
      {
        id: 'token',
        header: 'Token',
        width: 'minmax(168px, 2fr)',
        sort: sortOf('token'),
        cell: (t) => (
          <span className="flex min-w-0 items-center gap-1">
            {t.ta && <WatchStar ta={t.ta} symbol={t.symbol} />}
            <TokenLabel token={t} size="sm" href={t.ta ? tokenPath(t.ta) : undefined} badges />
          </span>
        ),
      },
      {
        id: 'price',
        header: 'Price',
        width: 'minmax(96px, 1fr)',
        align: 'right',
        sort: sortOf('price'),
        cell: (t) => <Price value={t.stats.priceQuote} unit={null} roll />,
      },
      {
        id: 'age',
        header: ageColumn?.header ?? 'Age',
        width: '72px',
        align: 'right',
        sort: ageColumn ? (a, b) => ageColumn.ts(b) - ageColumn.ts(a) : sortOf('age'),
        cell: (t) => <TimeAgo ts={ageTs(t)} />,
      },
      {
        id: 'txns',
        header: `Txns ${WINDOW_LABEL[w]}`,
        width: '84px',
        align: 'right',
        sort: sortOf('txns'),
        cell: (t) => <Txns t={t} w={w} />,
      },
      {
        id: 'volume',
        header: `Vol ${WINDOW_LABEL[w]}`,
        width: '92px',
        align: 'right',
        sort: sortOf('volume'),
        cell: (t) => <Compact value={t.stats.volumeQuote[w]} />,
      },
      {
        id: 'makers',
        header: 'Makers',
        width: '72px',
        align: 'right',
        sort: sortOf('makers'),
        cell: (t) => <Compact value={t.stats.makers[w]} />,
      },
      ...(['m5', 'h1', 'h6', 'h24'] as const).map(
        (win): Column<TokenWithStats> & { id: SortColumn } => ({
          id: win,
          header: WINDOW_LABEL[win],
          // "+1,400.3%" is nine characters: a narrower column cut the sign off big movers
          width: '88px',
          align: 'right',
          sort: sortOf(win),
          cell: (t) => <Change value={t.stats.change[win]} />,
        }),
      ),
      {
        id: 'liquidity',
        header: 'Liquidity',
        width: '92px',
        align: 'right',
        sort: sortOf('liquidity'),
        cell: (t) => <Compact value={t.stats.liquidityQuote} />,
      },
      {
        id: 'mcap',
        header: 'MCap',
        width: '92px',
        align: 'right',
        sort: sortOf('mcap'),
        cell: (t) => <Compact value={t.stats.mcapQuote} />,
      },
      {
        id: 'status',
        header: 'Status',
        width: '112px',
        sort: sortOf('status'),
        cell: (t) => <StatusCell t={t} />,
      },
    ];
    return all
      .filter((c) => !hide.includes(c.id))
      .map((c) => ({ ...c, sortDescFirst: DESC_FIRST.has(c.id) }));
  }, [w, rankOf, hide, ageColumn]);
}

export function TokenTable({
  rows,
  window: w,
  rankOf,
  sort,
  onSortChange,
  label,
  loading,
  error,
  onRetry,
  empty,
  flashRows,
  onVisibleKeysChange,
  onEndReached,
  height = 'calc(100dvh - 260px)',
  hide,
  ageColumn,
}: TokenTableProps) {
  const navigate = useNavigate();
  const columns = useTokenColumns(w, rankOf, hide, ageColumn);
  return (
    <DataTable
      label={label}
      columns={columns}
      rows={rows}
      rowKey={rowKey}
      loading={loading}
      error={error}
      onRetry={onRetry}
      empty={empty}
      sort={sort}
      onSortChange={(s) => onSortChange(s as SortState | null)}
      onRowClick={(t) => {
        if (t.ta) void navigate({ to: '/t/$ta', params: { ta: t.ta } });
      }}
      height={height}
      flash
      rowTone={() => 'chem'}
      flashRows={flashRows}
      animateReorder
      onVisibleKeysChange={onVisibleKeysChange}
      onEndReached={onEndReached}
    />
  );
}
