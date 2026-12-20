import { useMemo } from 'react';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { compareDec, type PulseFilters } from '@degen/sdk';
import type {
  Activity,
  ActivityKind,
  Address,
  Page,
  Pool,
  PulseColumn,
  TokenWithStats,
  Window,
} from '@degen/types';
import { useDegen } from '../context.tsx';
import { degenKeys } from '../keys.ts';
import { useChannel } from '../useChannel.ts';

const PULSE_MAX = 100;

/** Same filters as GET /pulse, applied to live upserts so the column stays consistent. */
export function matchesPulseFilters(t: TokenWithStats, f: PulseFilters): boolean {
  if (f.minMcap && compareDec(t.stats.mcapQuote, f.minMcap) < 0) return false;
  if (f.maxMcap && compareDec(t.stats.mcapQuote, f.maxMcap) > 0) return false;
  if (f.minHolders !== undefined && t.stats.holders < f.minHolders) return false;
  if (f.maxCreatorPct && compareDec(t.stats.risk.creatorPct, f.maxCreatorPct) > 0) return false;
  if (f.hasSocials !== undefined && f.hasSocials !== Object.keys(t.socials).length > 0)
    return false;
  if (f.q) {
    const q = f.q.toLowerCase();
    if (!t.symbol.toLowerCase().includes(q) && !t.name.toLowerCase().includes(q)) return false;
  }
  return true;
}

/** A pulse column (P13): REST snapshot plus live upserts/removals over `pulse:{col}`. */
export function usePulse(col: PulseColumn, filters: PulseFilters = {}) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const fKey = JSON.stringify(filters);
  const f = useMemo(() => JSON.parse(fKey) as PulseFilters, [fKey]);
  const key = degenKeys.pulse(col, f);
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => api.pulse(col, f, signal) });
  useChannel(
    `pulse:${col}`,
    (u) => {
      qc.setQueryData<TokenWithStats[]>(key, (prev) => {
        if (!prev) return prev;
        const rest = prev.filter((t) => t.ta !== u.item.ta);
        if (u.op === 'remove' || !matchesPulseFilters(u.item, f)) return rest;
        const idx = prev.findIndex((t) => t.ta === u.item.ta);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = u.item;
          return copy;
        }
        return [u.item, ...rest].slice(0, PULSE_MAX);
      });
    },
    () => void qc.invalidateQueries({ queryKey: key }),
  );
  return { ...query, tokens: query.data ?? [] };
}

/** Trending tokens for a window, refreshed every 30 s. */
export function useTrending(window: Window = 'h1', limit?: number) {
  const { api } = useDegen();
  const query = useQuery({
    queryKey: degenKeys.trending(window, limit),
    queryFn: ({ signal }) => api.trending(window, limit, signal),
    refetchInterval: 30_000,
  });
  return { ...query, tokens: query.data ?? [] };
}

/** Pools, paginated. */
export function usePools(sort: 'tvl' | 'volume24h' | 'new' = 'tvl') {
  const { api } = useDegen();
  const query = useInfiniteQuery({
    queryKey: degenKeys.pools(sort),
    queryFn: ({ pageParam, signal }) => api.pools({ sort, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const pools = useMemo(() => (query.data?.pages ?? []).flatMap((p) => p.items), [query.data]);
  return { ...query, pools, loadMore: query.fetchNextPage, hasMore: query.hasNextPage };
}

/** One pool, live over `pool:{id}`. */
export function usePool(id: number | null | undefined) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: degenKeys.pool(id ?? 0),
    queryFn: ({ signal }) => api.pool(id as number, signal),
    enabled: id !== null && id !== undefined,
  });
  useChannel(id ? `pool:${id}` : null, (p) => qc.setQueryData<Pool>(degenKeys.pool(p.id), p));
  return { ...query, pool: query.data ?? null };
}

/** Portfolio and PnL of an address; refetched when `wallet:{addr}` reports activity. */
export function usePortfolio(address: Address | null | undefined) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const key = degenKeys.portfolio(address ?? '');
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.portfolio(address as Address, signal),
    enabled: !!address,
  });
  useChannel(
    address ? `wallet:${address}` : null,
    () => void qc.invalidateQueries({ queryKey: key }),
  );
  return { ...query, portfolio: query.data ?? null };
}

/**
 * Activity of an address, newest first, with live `wallet:{addr}` entries prepended (dedupe by id).
 * `kind` filters by one kind or several (`['bridge_in', 'bridge_out']`).
 */
export function useActivity(
  address: Address | null | undefined,
  kind?: ActivityKind | readonly ActivityKind[],
) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const key = degenKeys.activity(address ?? '', kind);
  const kinds = kind === undefined ? null : typeof kind === 'string' ? [kind] : kind;
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) =>
      api.activity(address as Address, { kind, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: !!address,
  });
  useChannel(
    address ? `wallet:${address}` : null,
    (a) => {
      if (kinds && !kinds.includes(a.kind)) return;
      qc.setQueryData<InfiniteData<Page<Activity>, string | null>>(key, (prev) => {
        if (!prev || prev.pages.some((p) => p.items.some((x) => x.id === a.id))) return prev;
        const [first, ...rest] = prev.pages;
        if (!first) return prev;
        return { ...prev, pages: [{ ...first, items: [a, ...first.items] }, ...rest] };
      });
    },
    () => void qc.invalidateQueries({ queryKey: key }),
  );
  const items = useMemo(() => (query.data?.pages ?? []).flatMap((p) => p.items), [query.data]);
  return { ...query, activity: items, loadMore: query.fetchNextPage, hasMore: query.hasNextPage };
}
