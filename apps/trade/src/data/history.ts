/**
 * Portfolio value chart data (P13 §4): per wallet, activity and fees over the range plus the
 * candles of every token it held, folded in a Web Worker (`lib/history.ts`), then summed.
 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { DENOM } from '@degen/config';
import { degenKeys } from '@degen/react';
import type { DegenApi } from '@degen/sdk';
import { compareDec } from '@degen/sdk/amount';
import { taFromDenom } from '@degen/sdk/ta';
import type { Activity, Address, Portfolio, TokenWithStats } from '@degen/types';
import {
  RANGE,
  sumHistories,
  valueHistory,
  type HistoryInput,
  type HistoryPoint,
  type HistoryRange,
  type HistoryToken,
} from '../lib/history';
import { useTerminal } from '../terminal/context';

/** Pages of 100 read per wallet for activity and for fees. */
const MAX_PAGES = 10;
/** Tokens valued per wallet (the biggest holdings first). */
const MAX_TOKENS = 20;

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<
  number,
  { resolve: (p: HistoryPoint[]) => void; reject: (e: Error) => void }
>();

function inWorker(input: HistoryInput): Promise<HistoryPoint[]> {
  if (typeof Worker === 'undefined') return Promise.resolve(valueHistory(input));
  if (!worker) {
    worker = new Worker(new URL('../workers/history.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (
      e: MessageEvent<{ id: number; points?: HistoryPoint[]; error?: string }>,
    ) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.points) w.resolve(e.data.points);
      else w.reject(new Error(e.data.error ?? 'history failed'));
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker?.postMessage({ id, input });
  });
}

async function activitySince(api: DegenApi, address: Address, from: number, signal: AbortSignal) {
  const out: Activity[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await api.activity(address, { cursor, limit: 100 }, signal);
    out.push(...page.items);
    const last = page.items[page.items.length - 1];
    if (!page.next || !last || last.ts < from) break;
    cursor = page.next;
  }
  return out.filter((a) => a.ts >= from);
}

async function feesSince(api: DegenApi, address: Address, from: number, signal: AbortSignal) {
  const out: Array<{ ts: number; fee: string }> = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await api.txs({ address, cursor, limit: 100 }, signal);
    for (const t of page.items)
      if (t.signer === address && t.time >= from) out.push({ ts: t.time, fee: t.fee });
    const last = page.items[page.items.length - 1];
    if (!page.next || !last || last.time < from) break;
    cursor = page.next;
  }
  return out;
}

async function walletInput(
  api: DegenApi,
  qc: QueryClient,
  address: Address,
  range: HistoryRange,
  now: number,
  signal: AbortSignal,
): Promise<HistoryInput> {
  const { spanMs, tf } = RANGE[range];
  const from = now - spanMs;
  const [portfolio, activity, fees] = await Promise.all([
    qc.fetchQuery<Portfolio>({
      queryKey: degenKeys.portfolio(address),
      queryFn: ({ signal: s }) => api.portfolio(address, s),
      staleTime: 10_000,
    }),
    activitySince(api, address, from, signal),
    feesSince(api, address, from, signal),
  ]);
  const decimals = new Map<string, number>(
    portfolio.positions.map((p) => [`t/${p.ta}`, p.decimals]),
  );
  const balance = new Map<string, string>(portfolio.positions.map((p) => [`t/${p.ta}`, p.balance]));
  const denoms = new Set<string>(
    portfolio.positions.filter((p) => BigInt(p.balance) > 0n).map((p) => `t/${p.ta}`),
  );
  for (const a of activity)
    for (const x of a.amounts)
      if (x.denom !== DENOM.base && taFromDenom(x.denom)) denoms.add(x.denom);
  const value = new Map<string, string>(
    portfolio.positions.map((p) => [`t/${p.ta}`, p.valueQuote]),
  );
  const ordered = [...denoms]
    .sort((a, b) => compareDec(value.get(b) ?? '0', value.get(a) ?? '0'))
    .slice(0, MAX_TOKENS);
  const tokens: HistoryToken[] = await Promise.all(
    ordered.map(async (denom) => {
      const ta = taFromDenom(denom) as string;
      let dec = decimals.get(denom);
      if (dec === undefined) {
        const t = await qc.fetchQuery<TokenWithStats>({
          queryKey: degenKeys.token(ta),
          queryFn: ({ signal: s }) => api.token(ta, s),
          staleTime: 60_000,
        });
        dec = t.decimals;
      }
      const candles = await api.candles(ta, { tf, from, to: now }, signal);
      return { denom, decimals: dec, balance: balance.get(denom) ?? '0', candles };
    }),
  );
  return { now, range, native: portfolio.native, tokens, activity, fees };
}

export function useValueHistory(addresses: readonly Address[], range: HistoryRange) {
  const { api } = useTerminal();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ['trade', 'value-history', addresses.join('|'), range],
    enabled: addresses.length > 0,
    staleTime: 60_000,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const now = Date.now();
      const inputs = await Promise.all(
        addresses.map((a) => walletInput(api, qc, a, range, now, signal)),
      );
      const series = await Promise.all(inputs.map(inWorker));
      return sumHistories(series);
    },
  });
}
