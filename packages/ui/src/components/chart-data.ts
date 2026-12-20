/**
 * Pure mapping from API candles (02 §2, Dec strings, unix ms) to Lightweight Charts bars.
 * Dec → number happens only here, at the rendering boundary (display only, never money math).
 */
import type { Candle } from '@degen/types';
import { decToNumber, mulDec } from '../lib/decimal';

export interface Bar {
  time: number; // UTC seconds
  open: number;
  high: number;
  low: number;
  close: number;
}
export interface VolumeBar {
  time: number;
  value: number;
  up: boolean;
}

export interface ChartMarker {
  /** unix ms of the trade */
  t: number;
  side: 'buy' | 'sell';
  /** short label, e.g. "+1.2K" */
  label?: string;
  /**
   * tracker palette index 1..8 (03 §2): a tracked wallet's trade, drawn as a circle in its label
   * colour instead of the up/down triangle of your own trades (P13)
   */
  tag?: number;
}

/**
 * Horizontal price level (P13: the average entry price). `price` is DEGEN per whole token; in mcap
 * mode the chart multiplies it by the supply like the candles.
 */
export interface ChartPriceLine {
  id: string;
  price: string;
  /** axis label, e.g. "AVG ENTRY" */
  label: string;
  tone?: 'chem' | 'bone' | 'wait';
}

/** Value of a price line on the chart scale (display only). */
export function priceLineValue(
  price: string,
  mode: ChartMode = 'price',
  supply: string | null = null,
): number {
  return decToNumber(mode === 'mcap' && supply ? mulDec(price, supply) : price);
}

export type ChartMode = 'price' | 'mcap';

/** Candles → OHLC bars. In mcap mode prices are multiplied by the supply (whole tokens). */
export function toBars(
  candles: Candle[],
  mode: ChartMode = 'price',
  supply: string | null = null,
): Bar[] {
  const k = mode === 'mcap' && supply ? supply : null;
  const v = (d: string) => decToNumber(k ? mulDec(d, k) : d);
  const out: Bar[] = [];
  let last = -Infinity;
  for (const c of candles) {
    const time = Math.floor(c.t / 1000);
    if (time <= last) continue; // chart requires strictly increasing time
    last = time;
    out.push({ time, open: v(c.o), high: v(c.h), low: v(c.l), close: v(c.c) });
  }
  return out;
}

export function toVolume(candles: Candle[]): VolumeBar[] {
  const out: VolumeBar[] = [];
  let last = -Infinity;
  for (const c of candles) {
    const time = Math.floor(c.t / 1000);
    if (time <= last) continue;
    last = time;
    out.push({ time, value: decToNumber(c.v), up: decToNumber(c.c) >= decToNumber(c.o) });
  }
  return out;
}

/** Snaps trade markers to the candle that contains them; drops markers outside the data. */
export function snapMarkers(
  markers: ChartMarker[],
  bars: Bar[],
): Array<ChartMarker & { time: number }> {
  if (bars.length === 0) return [];
  const times = bars.map((b) => b.time);
  const firstTime = times[0] ?? Infinity;
  const out: Array<ChartMarker & { time: number }> = [];
  for (const m of markers) {
    const ts = Math.floor(m.t / 1000);
    if (ts < firstTime) continue;
    // binary search: last candle that opened at or before the trade
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((times[mid] ?? Infinity) <= ts) lo = mid;
      else hi = mid - 1;
    }
    const time = times[lo];
    if (time !== undefined) out.push({ ...m, time });
  }
  return out.sort((a, b) => a.time - b.time);
}

export type UpdateKind = 'none' | 'update-last' | 'append' | 'prepend' | 'reset';

/** Decides how to push new candles into the chart without a full redraw (P07 §3). */
export function diffCandles(prev: Candle[], next: Candle[]): { kind: UpdateKind; added: number } {
  const pFirst = prev[0];
  const nFirst = next[0];
  const pLast = prev[prev.length - 1];
  const nLast = next[next.length - 1];
  if (!pFirst || !nFirst || !pLast || !nLast)
    return { kind: next.length ? 'reset' : 'none', added: 0 };
  const p0 = pFirst.t;
  const n0 = nFirst.t;
  if (n0 === p0) {
    if (next.length === prev.length) {
      const a = pLast;
      const b = nLast;
      const same =
        a.t === b.t && a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c && a.v === b.v;
      return same ? { kind: 'none', added: 0 } : { kind: 'update-last', added: 0 };
    }
    if (next.length === prev.length + 1 && next[prev.length - 1]?.t === pLast.t) {
      return { kind: 'append', added: 1 };
    }
    return { kind: 'reset', added: 0 };
  }
  if (n0 < p0) {
    const idx = next.findIndex((c) => c.t === p0);
    if (idx > 0 && next.length - idx === prev.length) return { kind: 'prepend', added: idx };
  }
  return { kind: 'reset', added: 0 };
}
