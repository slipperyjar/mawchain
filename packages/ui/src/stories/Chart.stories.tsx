import type { Meta, StoryObj } from '@storybook/react-vite';
import type { Candle, Timeframe } from '@degen/types';
import { useEffect, useState } from 'react';
import { NOW, demoCandles } from '../../fixtures/demo';
import { CandleChart, type ChartMode } from '../components/CandleChart';
import { Badge, StencilLabel } from '../components/feedback';

const meta: Meta = { title: 'Data/CandleChart', tags: ['visual'] };
export default meta;

function Demo({ live = false }: { live?: boolean }) {
  const [tf, setTf] = useState<Timeframe>('1m');
  const [mode, setMode] = useState<ChartMode>('price');
  const [candles, setCandles] = useState<Candle[]>(() => demoCandles(160));
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => {
      setCandles((cs) => {
        const last = cs[cs.length - 1];
        if (!last) return cs;
        const c = (Number(last.c) * (1 + (Math.random() - 0.48) * 0.02)).toFixed(12);
        const upd = {
          ...last,
          c,
          h: Math.max(Number(last.h), Number(c)).toFixed(12),
          l: Math.min(Number(last.l), Number(c)).toFixed(12),
        };
        return [...cs.slice(0, -1), upd];
      });
    }, 700);
    return () => clearInterval(id);
  }, [live]);
  return (
    <CandleChart
      candles={candles}
      timeframe={tf}
      onTimeframe={setTf}
      mode={mode}
      onModeChange={setMode}
      supply="1000000000"
      markers={[
        { t: NOW - 100 * 60_000, side: 'buy', label: '+25' },
        { t: NOW - 30 * 60_000, side: 'sell', label: '−12' },
      ]}
      // history paging only in the Live story: static stories must render the same frame every time
      onLoadMore={
        !live
          ? undefined
          : () =>
              setCandles((cs) => {
                const first = cs[0];
                if (!first || cs.length >= 400) return cs;
                const older = demoCandles(80, 60_000, 9, Number(first.o)).map((c) => ({
                  ...c,
                  t: c.t - (NOW - first.t),
                }));
                return [...older, ...cs];
              })
      }
      toolbarEnd={
        <>
          <Badge kind="DEMO" />
          <StencilLabel tone="chem" dot>
            LIVE
          </StencilLabel>
        </>
      }
    />
  );
}

export const Comfort: StoryObj = { render: () => <Demo />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Demo />, parameters: { density: 'dense' } };
export const Live: StoryObj = { tags: ['!visual'], render: () => <Demo live /> };
export const Loading: StoryObj = {
  render: () => <CandleChart candles={[]} timeframe="1m" loading />,
};
export const Empty: StoryObj = { render: () => <CandleChart candles={[]} timeframe="1m" /> };
export const Errored: StoryObj = {
  name: 'Error',
  render: () => (
    <CandleChart
      candles={[]}
      timeframe="1m"
      error="Candles unavailable."
      onRetry={() => undefined}
    />
  ),
};
