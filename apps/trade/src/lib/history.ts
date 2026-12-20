/**
 * Portfolio value over time (P13 §4) rebuilt from indexer data, no extra endpoint: start from the
 * current balances, walk the wallet's activity (bank deltas per tx) and tx fees backwards, and value
 * the holdings at each sample time with the token's candle close. All amounts BigInt (udegen); the
 * candle close is a Dec price per whole token. Runs in a Web Worker for large histories.
 */
import { DENOM } from '@degen/config';
import type { Activity, Candle } from '@degen/types';
import { valueQuoteBase } from './position';

export type HistoryRange = '24h' | '7d';

export const RANGE: Record<HistoryRange, { spanMs: number; stepMs: number; tf: '15m' | '1h' }> = {
  '24h': { spanMs: 24 * 3_600_000, stepMs: 15 * 60_000, tf: '15m' },
  '7d': { spanMs: 7 * 24 * 3_600_000, stepMs: 3_600_000, tf: '1h' },
};

export interface HistoryToken {
  denom: string;
  decimals: number;
  /** current balance, base units */
  balance: string;
  /** candles over the range, oldest first */
  candles: Candle[];
}

export interface HistoryInput {
  now: number;
  range: HistoryRange;
  /** current udegen balance */
  native: string;
  tokens: HistoryToken[];
  /** activity with `ts >= now - span` (any order) */
  activity: Array<Pick<Activity, 'ts' | 'amounts' | 'success'>>;
  /** fees paid by the wallet as signer, `ts >= now - span` */
  fees: Array<{ ts: number; fee: string }>;
}

export interface HistoryPoint {
  t: number;
  /** udegen */
  value: string;
}

/** Close of the last candle at or before `t`; null before the first candle. */
export function priceAt(candles: readonly Candle[], t: number): string | null {
  let lo = 0;
  let hi = candles.length - 1;
  let hit: Candle | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = candles[mid] as Candle;
    if (c.t <= t) {
      hit = c;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return hit ? hit.c : null;
}

interface Delta {
  ts: number;
  denom: string;
  /** signed change the event made to the balance */
  amount: bigint;
}

export function valueHistory(input: HistoryInput): HistoryPoint[] {
  const { spanMs, stepMs } = RANGE[input.range];
  const from = input.now - spanMs;
  const holdings = new Map<string, bigint>([[DENOM.base, BigInt(input.native)]]);
  const meta = new Map<string, HistoryToken>();
  for (const t of input.tokens) {
    holdings.set(t.denom, BigInt(t.balance));
    meta.set(t.denom, t);
  }

  const deltas: Delta[] = [];
  for (const a of input.activity) {
    if (!a.success || a.ts < from) continue;
    for (const x of a.amounts)
      deltas.push({
        ts: a.ts,
        denom: x.denom,
        amount: x.dir === 'in' ? BigInt(x.amount) : -BigInt(x.amount),
      });
  }
  for (const f of input.fees)
    if (f.ts >= from) deltas.push({ ts: f.ts, denom: DENOM.base, amount: -BigInt(f.fee) });
  deltas.sort((a, b) => b.ts - a.ts);

  const times: number[] = [];
  for (let t = input.now; t >= from; t -= stepMs) times.push(t);

  const value = (t: number): bigint => {
    let v = holdings.get(DENOM.base) ?? 0n;
    for (const [denom, bal] of holdings) {
      if (denom === DENOM.base || bal <= 0n) continue;
      const m = meta.get(denom);
      if (!m) continue;
      const p = priceAt(m.candles, t);
      if (p) v += valueQuoteBase(p, bal, m.decimals);
    }
    return v;
  };

  const out: HistoryPoint[] = [];
  let i = 0;
  for (const t of times) {
    // undo every change that happened after t
    while (i < deltas.length && (deltas[i] as Delta).ts > t) {
      const d = deltas[i] as Delta;
      holdings.set(d.denom, (holdings.get(d.denom) ?? 0n) - d.amount);
      i++;
    }
    out.push({ t, value: value(t).toString() });
  }
  return out.reverse();
}

/** Point-wise sum of several wallets' histories (same sample times). */
export function sumHistories(list: readonly HistoryPoint[][]): HistoryPoint[] {
  const first = list[0];
  if (!first) return [];
  return first.map((p, i) => ({
    t: p.t,
    value: list.reduce((acc, h) => acc + BigInt(h[i]?.value ?? '0'), 0n).toString(),
  }));
}
