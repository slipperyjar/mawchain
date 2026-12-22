import { describe, expect, it } from 'vitest';
import type { Candle } from '@degen/types';
import {
  MAX_MARKERS_PER_BAR,
  diffCandles,
  priceLineValue,
  snapMarkers,
  stackMarkers,
  toBars,
  toVolume,
} from '../src/components/chart-data';

const c = (t: number, close: string, v = '10'): Candle => ({
  t,
  o: close,
  h: close,
  l: close,
  c: close,
  v,
  n: 1,
});

describe('chart data', () => {
  const candles = [c(60_000, '0.000001'), c(120_000, '0.000002'), c(180_000, '0.000003')];

  it('converts candles to seconds-based bars and mcap mode', () => {
    const bars = toBars(candles);
    expect(bars[0]).toMatchObject({ time: 60, close: 0.000001 });
    const mcap = toBars(candles, 'mcap', '1000000000');
    expect(mcap[2]?.close).toBeCloseTo(3000, 6);
    expect(toVolume(candles)).toHaveLength(3);
  });

  it('classifies updates for incremental chart rendering', () => {
    expect(diffCandles(candles, candles).kind).toBe('none');
    expect(diffCandles(candles, [...candles.slice(0, 2), c(180_000, '0.000004')]).kind).toBe(
      'update-last',
    );
    expect(diffCandles(candles, [...candles, c(240_000, '0.000004')])).toEqual({
      kind: 'append',
      added: 1,
    });
    expect(diffCandles(candles, [c(0, '0.000001'), ...candles])).toEqual({
      kind: 'prepend',
      added: 1,
    });
    expect(diffCandles(candles, [c(999_000, '1')]).kind).toBe('reset');
  });

  it('snaps trade markers to the candle that contains them', () => {
    const snapped = snapMarkers([{ t: 125_000, side: 'buy', label: 'B' }], toBars(candles));
    expect(snapped[0]?.time).toBe(120);
  });

  it('keeps the tracker tag of a marker when snapping (P13)', () => {
    const snapped = snapMarkers([{ t: 130_000, side: 'sell', tag: 3 }], toBars(candles));
    expect(snapped[0]).toMatchObject({ time: 120, side: 'sell', tag: 3 });
  });

  it('merges a burst of trades on one candle into one marker per side and tag', () => {
    const bars = toBars(candles);
    const burst = [1, 2, 3, 4, 5].map((i) => ({
      t: 120_000 + i * 1000,
      side: 'buy' as const,
      label: `B${i}`,
    }));
    const out = stackMarkers(snapMarkers([...burst, { t: 125_500, side: 'sell' }], bars));
    expect(out).toHaveLength(2);
    expect(out.find((m) => m.side === 'buy')).toMatchObject({ time: 120, label: 'B5 ×5' });
    const sell = out.find((m) => m.side === 'sell');
    expect(sell?.time).toBe(120);
    expect(sell?.label).toBeUndefined();
  });

  it('keeps own trades and caps the markers on one side of one candle', () => {
    const bars = toBars(candles);
    const tagged = [1, 2, 3, 4, 5, 6].map((tag) => ({
      t: 121_000 + tag,
      side: 'buy' as const,
      tag,
    }));
    const out = stackMarkers(
      snapMarkers([...tagged, { t: 121_500, side: 'buy', label: 'Me' }], bars),
    );
    expect(out).toHaveLength(MAX_MARKERS_PER_BAR);
    expect(out.some((m) => m.label === 'Me' && m.tag === undefined)).toBe(true);
  });

  it('puts a price line on the same scale as the candles (P13 average entry)', () => {
    expect(priceLineValue('0.000002')).toBeCloseTo(0.000002, 12);
    // mcap mode multiplies by the supply in whole tokens, like toBars
    expect(priceLineValue('0.000003', 'mcap', '1000000000')).toBeCloseTo(3000, 6);
    // mcap mode without a supply falls back to the price
    expect(priceLineValue('0.5', 'mcap', null)).toBe(0.5);
  });
});
