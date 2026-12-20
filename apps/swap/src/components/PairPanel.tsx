/**
 * Right side of the swap screen (a tab on mobile): the pair chart (`CandleChart`, priced in DEGEN)
 * and the token's latest trades, live over WS. For a token/token pair the "to" token is charted.
 */
import { useState } from 'react';
import { useCandles, useTrades } from '@degen/react';
import { DENOM } from '@degen/config';
import { taFromDenom } from '@degen/sdk';
import type { Timeframe } from '@degen/types';
import {
  CandleChart,
  EmptyState,
  NotchedCard,
  OpenIn,
  StencilLabel,
  TradeFeed,
  type ChartMode,
} from '@degen/ui';
import { useTokenMeta } from '../hooks/useTokenMeta.ts';
import { chartDenom } from '../lib/chart.ts';
import { displaySymbol } from '../lib/tokens.ts';
import { TokenChip } from './TokenChip.tsx';

export function PairPanel({
  denomIn,
  denomOut,
}: {
  denomIn: string | null;
  denomOut: string | null;
}) {
  const denom = chartDenom(denomIn, denomOut);
  const ta = denom ? taFromDenom(denom) : null;
  const { token } = useTokenMeta(denom);
  const [tf, setTf] = useState<Timeframe>('1m');
  const [mode, setMode] = useState<ChartMode>('price');
  const candles = useCandles(ta, tf);
  const trades = useTrades(ta, { limit: 50 });

  if (!ta || !token) {
    return (
      <NotchedCard title="Chart" className="crosses">
        <EmptyState
          phrase="Hold the line — pick a token."
          hint={`Charts show a token's price in ${DENOM.display}.`}
        />
      </NotchedCard>
    );
  }
  const pairWithNative = denomIn === DENOM.base || denomOut === DENOM.base;
  return (
    <div className="grid min-w-0 gap-gap" data-testid="pair-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TokenChip token={token} size="md" showName showTa />
        <OpenIn ta={ta} origin={token.origin} status={token.status} current="swap" />
      </div>
      <CandleChart
        candles={candles.candles}
        timeframe={tf}
        onTimeframe={setTf}
        mode={mode}
        onModeChange={setMode}
        supply={token.totalSupply}
        height={360}
        loading={candles.isLoading}
        error={candles.isError ? 'Chart data is unavailable.' : undefined}
        onRetry={() => void candles.refetch()}
        toolbarEnd={
          !pairWithNative ? (
            <StencilLabel tone="faint">
              {displaySymbol(token)} in {DENOM.display}
            </StencilLabel>
          ) : undefined
        }
      />
      <NotchedCard title="Latest trades" flush>
        <TradeFeed
          trades={trades.trades}
          tokenDecimals={token.decimals}
          tokenSymbol={displaySymbol(token)}
          loading={trades.isLoading}
          error={trades.isError ? 'Trades are unavailable.' : null}
          onRetry={() => void trades.refetch()}
          onEndReached={trades.hasMore ? () => void trades.loadMore() : undefined}
          height={360}
        />
      </NotchedCard>
    </div>
  );
}
