import { useCallback, useMemo } from 'react';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import type {
  Candle,
  Page,
  Timeframe,
  TokenAddress,
  TokenStats,
  TokenWithStats,
  Trade,
} from '@degen/types';
import { useDegen } from '../context.tsx';
import { degenKeys } from '../keys.ts';
import { useChannel } from '../useChannel.ts';

const MAX_LIVE_TRADES = 500;
const MAX_CANDLES = 1500;

/** Token with stats (REST); live stats come from `useTokenStats`. */
export function useToken(ta: TokenAddress | null | undefined) {
  const { api } = useDegen();
  const query = useQuery({
    queryKey: degenKeys.token(ta ?? ''),
    queryFn: ({ signal }) => api.token(ta as TokenAddress, signal),
    enabled: !!ta,
  });
  return { ...query, token: query.data ?? null };
}

/** Token stats: REST, then live over WS `token:{ta}` (at most once a second). */
export function useTokenStats(ta: TokenAddress | null | undefined) {
  const qc = useQueryClient();
  const q = useToken(ta);
  useChannel(ta ? `token:${ta}` : null, (stats) => {
    if (!ta) return;
    qc.setQueryData<TokenWithStats>(degenKeys.token(ta), (prev) =>
      prev ? { ...prev, stats } : prev,
    );
  });
  return { ...q, stats: (q.token?.stats ?? null) as TokenStats | null };
}

export interface TradeFilters {
  trader?: string;
  side?: 'buy' | 'sell';
  minQuote?: string;
  limit?: number;
}

function matches(t: Trade, f: TradeFilters): boolean {
  return (
    (!f.trader || t.trader === f.trader) &&
    (!f.side || t.side === f.side) &&
    (!f.minQuote || BigInt(t.quoteAmount) >= BigInt(f.minQuote))
  );
}

/**
 * Trades of a token, newest first: REST pages plus live `trades:{ta}` with de-duplication by id.
 * A WS gap (missed seq) refetches the first page.
 */
export function useTrades(ta: TokenAddress | null | undefined, filters: TradeFilters = {}) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const f = useMemo(
    () => ({
      trader: filters.trader,
      side: filters.side,
      minQuote: filters.minQuote,
      limit: filters.limit,
    }),
    [filters.trader, filters.side, filters.minQuote, filters.limit],
  );
  const key = degenKeys.trades(ta ?? '', f);
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) =>
      api.trades(ta as TokenAddress, { ...f, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: !!ta,
  });
  useChannel(
    ta ? `trades:${ta}` : null,
    (trade) => {
      if (!matches(trade, f)) return;
      qc.setQueryData<InfiniteData<Page<Trade>, string | null>>(key, (prev) => {
        if (!prev || prev.pages.some((p) => p.items.some((t) => t.id === trade.id))) return prev;
        const [first, ...rest] = prev.pages;
        if (!first) return prev;
        return {
          ...prev,
          pages: [{ ...first, items: [trade, ...first.items].slice(0, MAX_LIVE_TRADES) }, ...rest],
        };
      });
    },
    () => void qc.invalidateQueries({ queryKey: key }),
  );
  const trades = useMemo(() => {
    const seen = new Set<string>();
    return (query.data?.pages ?? [])
      .flatMap((p) => p.items)
      .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  }, [query.data]);
  const loadMore = useCallback(() => query.fetchNextPage(), [query]);
  return { ...query, trades, loadMore, hasMore: query.hasNextPage };
}

/** Candles: REST history plus WS `candles:{ta}:{tf}` updating the last candle (or appending). */
export function useCandles(ta: TokenAddress | null | undefined, tf: Timeframe) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const key = degenKeys.candles(ta ?? '', tf);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.candles(ta as TokenAddress, { tf }, signal),
    enabled: !!ta,
    staleTime: 60_000,
  });
  useChannel(
    ta ? `candles:${ta}:${tf}` : null,
    (c) => {
      qc.setQueryData<Candle[]>(key, (prev) => {
        if (!prev) return prev;
        const last = prev[prev.length - 1];
        if (last && last.t === c.t) return [...prev.slice(0, -1), c];
        if (last && c.t < last.t) return prev;
        return [...prev, c].slice(-MAX_CANDLES);
      });
    },
    () => void qc.invalidateQueries({ queryKey: key }),
  );
  return { ...query, candles: query.data ?? [] };
}

/** Top holders (module accounts tagged), refreshed every 15 s. */
export function useHolders(ta: TokenAddress | null | undefined, limit = 100) {
  const { api } = useDegen();
  const query = useQuery({
    queryKey: degenKeys.holders(ta ?? '', limit),
    queryFn: ({ signal }) => api.holders(ta as TokenAddress, limit, signal),
    enabled: !!ta,
    refetchInterval: 15_000,
  });
  return { ...query, holders: query.data ?? [] };
}

/** Top traders by PnL, refreshed every 30 s. */
export function useTopTraders(ta: TokenAddress | null | undefined, limit = 50) {
  const { api } = useDegen();
  const query = useQuery({
    queryKey: degenKeys.topTraders(ta ?? '', limit),
    queryFn: ({ signal }) => api.topTraders(ta as TokenAddress, limit, signal),
    enabled: !!ta,
    refetchInterval: 30_000,
  });
  return { ...query, traders: query.data ?? [] };
}
