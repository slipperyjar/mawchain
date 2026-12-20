/**
 * Data of the embed without TanStack Query or the wallet stack: one REST snapshot plus live
 * `token:{ta}` and `candles:{ta}:{tf}` over the shared WebSocket. A seq gap refetches the candles.
 */
import { useEffect, useMemo, useState } from 'react';
import { DegenApi } from '@degen/sdk/api';
import { DegenSocket } from '@degen/sdk/ws';
import type { Candle, Timeframe, TokenAddress, TokenWithStats } from '@degen/types';

const MAX_CANDLES = 1500;

/** Applies a live candle: replace the last one, append a newer one, ignore an older one. */
export function mergeCandle(list: readonly Candle[], c: Candle): Candle[] {
  const last = list[list.length - 1];
  if (last && last.t === c.t) return [...list.slice(0, -1), c];
  if (last && c.t < last.t) return list as Candle[];
  return [...list, c].slice(-MAX_CANDLES);
}

export function useEmbedClients() {
  // no cookies: the embed never signs in
  return useMemo(
    () => ({ api: new DegenApi({ credentials: 'omit' }), ws: new DegenSocket({ batchMs: 100 }) }),
    [],
  );
}

export function useEmbedToken(api: DegenApi, ws: DegenSocket, ta: TokenAddress) {
  const [token, setToken] = useState<TokenWithStats | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setError(null);
    api
      .token(ta, ctrl.signal)
      .then(setToken)
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e : new Error(String(e)));
      });
    const off = ws.subscribe(`token:${ta}`, (stats) =>
      setToken((t) => (t && stats.updatedAt >= t.stats.updatedAt ? { ...t, stats } : t)),
    );
    return () => {
      ctrl.abort();
      off();
    };
  }, [api, ws, ta, attempt]);
  return { token, error, retry: () => setAttempt((n) => n + 1) };
}

export function useEmbedCandles(api: DegenApi, ws: DegenSocket, ta: TokenAddress, tf: Timeframe) {
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    const load = () =>
      api
        .candles(ta, { tf }, ctrl.signal)
        .then((list) => {
          setCandles(list.slice(-MAX_CANDLES));
          setLoading(false);
        })
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return;
          setError(e instanceof Error ? e : new Error(String(e)));
          setLoading(false);
        });
    void load();
    const off = ws.subscribe(
      `candles:${ta}:${tf}`,
      (c) => setCandles((list) => mergeCandle(list, c)),
      { onGap: () => void load() },
    );
    return () => {
      ctrl.abort();
      off();
    };
  }, [api, ws, ta, tf, attempt]);
  return { candles, loading, error, retry: () => setAttempt((n) => n + 1) };
}
