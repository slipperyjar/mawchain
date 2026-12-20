/**
 * Price/mcap chart of the token page (P12 §2), loaded lazily with lightweight-charts. Candles come
 * from REST and stay live over `candles:{ta}:{tf}`. The mcap scale uses the supply implied by the
 * stats (mcap ÷ price), so it matches the header even after burns.
 */
import type { ChartMode, LiveStatus } from '@degen/ui';
import { CandleChart, DEFAULT_TIMEFRAMES, LiveDot, NotchedCard } from '@degen/ui';
import { useCandles } from '@degen/react';
import type { Timeframe, TokenWithStats } from '@degen/types';
import { errorText } from '../../lib/errors';
import { impliedSupply } from '../../lib/metrics';

export interface ChartPanelProps {
  token: TokenWithStats;
  timeframe: Timeframe;
  mode: ChartMode;
  onTimeframe: (tf: Timeframe) => void;
  onMode: (m: ChartMode) => void;
  live: LiveStatus;
}

export default function ChartPanel({
  token,
  timeframe,
  mode,
  onTimeframe,
  onMode,
  live,
}: ChartPanelProps) {
  const ta = token.ta as string;
  const q = useCandles(ta, timeframe);
  return (
    <NotchedCard flush aria-label="Chart">
      <CandleChart
        candles={q.candles}
        timeframe={timeframe}
        onTimeframe={onTimeframe}
        timeframes={DEFAULT_TIMEFRAMES}
        mode={mode}
        onModeChange={onMode}
        supply={impliedSupply(token)}
        height={420}
        loading={q.isLoading}
        error={q.error ? errorText(q.error) : undefined}
        onRetry={() => void q.refetch()}
        toolbarEnd={<LiveDot status={live} label={live === 'live' ? 'Live' : 'Reconnecting'} />}
      />
    </NotchedCard>
  );
}
