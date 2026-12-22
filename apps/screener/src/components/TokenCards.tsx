/**
 * "Compact cards" view for phones (P12 §5): one card per token in a virtualized list, the same
 * live data and flashes as the table. Sorting comes from the toolbar select.
 */
import { useMemo, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { TokenWithStats, Window } from '@degen/types';
import { Change, Compact, DataTable, Price, TimeAgo, TokenLabel, type Column } from '@degen/ui';
import { StatusCell, WatchStar, WINDOW_LABEL, rowKey, tokenPath } from './TokenTable';

// three lines (name and price, five stats, status) at Geist sizes; 84 px cut the status badge
export const CARD_ROW_PX = 104;

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col items-start">
      <span className="mark">{label}</span>
      <span className="font-mono tabular text-13 text-bone">{children}</span>
    </span>
  );
}

export function TokenCard({ t, w, rank }: { t: TokenWithStats; w: Window; rank: number | null }) {
  const x = t.stats.txns[w];
  return (
    <div className="flex w-full min-w-0 flex-col gap-1 py-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1">
          {rank !== null && <span className="mark w-7 shrink-0 text-right">{rank}</span>}
          {t.ta && <WatchStar ta={t.ta} symbol={t.symbol} />}
          <TokenLabel token={t} size="sm" href={t.ta ? tokenPath(t.ta) : undefined} />
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <Price value={t.stats.priceQuote} unit={null} roll />
          <Change value={t.stats.change[w]} pill />
        </span>
      </div>
      <div className="grid grid-cols-5 gap-2 pl-8">
        <Stat label="MCap">
          <Compact value={t.stats.mcapQuote} />
        </Stat>
        <Stat label="Liq">
          <Compact value={t.stats.liquidityQuote} />
        </Stat>
        <Stat label={`Vol ${WINDOW_LABEL[w]}`}>
          <Compact value={t.stats.volumeQuote[w]} />
        </Stat>
        <Stat label="Txns">
          <Compact value={x.buys + x.sells} />
        </Stat>
        <Stat label="Age">
          <TimeAgo ts={t.createdAt} />
        </Stat>
      </div>
      <div className="pl-8">
        <StatusCell t={t} />
      </div>
    </div>
  );
}

export interface TokenCardsProps {
  rows: TokenWithStats[] | null;
  window: Window;
  rankOf: ((t: TokenWithStats) => number) | null;
  label: string;
  loading?: boolean;
  error?: ReactNode;
  onRetry?: () => void;
  empty?: ReactNode;
  flashRows?: ReadonlyMap<string, 'up' | 'down'>;
  onVisibleKeysChange?: (keys: string[]) => void;
  onEndReached?: () => void;
  height?: number | string;
}

export function TokenCards({ rows, window: w, rankOf, height, ...rest }: TokenCardsProps) {
  const navigate = useNavigate();
  const columns = useMemo<Array<Column<TokenWithStats>>>(
    () => [
      {
        id: 'card',
        header: 'Tokens',
        width: 'minmax(0, 1fr)',
        cell: (t) => <TokenCard t={t} w={w} rank={rankOf ? rankOf(t) : null} />,
      },
    ],
    [w, rankOf],
  );
  return (
    <DataTable
      {...rest}
      columns={columns}
      rows={rows}
      rowKey={rowKey}
      rowHeight={CARD_ROW_PX}
      manualSort
      height={height ?? 'calc(100dvh - 260px)'}
      flash
      rowTone={() => 'chem'}
      animateReorder
      onRowClick={(t) => {
        if (t.ta) void navigate({ to: '/t/$ta', params: { ta: t.ta } });
      }}
    />
  );
}
