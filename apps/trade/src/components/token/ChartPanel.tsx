/**
 * Token chart (P13 §3): mcap by default (price on demand), 1s…1d, your trades as triangles with the
 * DEGEN amount, the average entry as a dashed line, and on demand the tracked wallets' trades as
 * dots in their label colours.
 */
import { useMemo } from 'react';
import { DENOM } from '@degen/config';
import { useCandles } from '@degen/react';
import { baseToDec } from '@degen/sdk/amount';
import type { Address, TokenWithStats, Trade } from '@degen/types';
import {
  CandleChart,
  Switch,
  formatCompact,
  type ChartMarker,
  type ChartPriceLine,
} from '@degen/ui';
import { tagOf } from '../../lib/tracker';
import { useSettings } from '../../state/settings';
import { useTracked } from '../../state/tracked';
import type { PendingTrade } from '../../trade/pending';

export interface ChartPanelProps {
  token: TokenWithStats;
  /** your confirmed trades in this token */
  mine: readonly Trade[];
  pending: readonly PendingTrade[];
  /** recent trades of everyone (for the tracked wallets' markers) */
  recent: readonly Trade[];
  /** average entry, DEGEN per whole token; null without a balance */
  avgEntry: string | null;
  height?: number;
}

const label = (udegen: string) => formatCompact(baseToDec(udegen, DENOM.exponent));

export function ChartPanel({
  token,
  mine,
  pending,
  recent,
  avgEntry,
  height = 380,
}: ChartPanelProps) {
  const ta = token.ta ?? '';
  const prefs = useSettings((s) => s.prefs);
  const setPrefs = useSettings((s) => s.setPrefs);
  const tracked = useTracked((s) => s.wallets);
  const { candles, isLoading, error, refetch } = useCandles(ta, prefs.timeframe);
  const supply = useMemo(
    () => baseToDec(token.totalSupply, token.decimals),
    [token.totalSupply, token.decimals],
  );

  const markers = useMemo<ChartMarker[]>(() => {
    const out: ChartMarker[] = [];
    for (const t of mine) out.push({ t: t.ts, side: t.side, label: label(t.quoteAmount) });
    for (const p of pending) out.push({ t: p.ts, side: p.side, label: label(p.quoteAmount) });
    if (prefs.showTracked && tracked.length) {
      const byAddr = new Map<Address, number>(tracked.map((w) => [w.address, tagOf(w)]));
      for (const t of recent) {
        const tag = byAddr.get(t.trader);
        if (tag) out.push({ t: t.ts, side: t.side, label: label(t.quoteAmount), tag });
      }
    }
    return out;
  }, [mine, pending, recent, tracked, prefs.showTracked]);

  const priceLines = useMemo<ChartPriceLine[]>(
    () => (avgEntry ? [{ id: 'avg', price: avgEntry, label: 'AVG ENTRY', tone: 'chem' }] : []),
    [avgEntry],
  );

  return (
    <CandleChart
      candles={candles}
      timeframe={prefs.timeframe}
      onTimeframe={(tf) => setPrefs({ timeframe: tf })}
      mode={prefs.chartMode}
      onModeChange={(m) => setPrefs({ chartMode: m })}
      supply={supply}
      markers={markers}
      priceLines={priceLines}
      height={height}
      loading={isLoading}
      error={error ? 'Chart did not load' : undefined}
      onRetry={() => void refetch()}
      toolbarEnd={
        <Switch
          checked={prefs.showTracked}
          onChange={(v) => setPrefs({ showTracked: v })}
          label="Tracked"
        />
      }
    />
  );
}
