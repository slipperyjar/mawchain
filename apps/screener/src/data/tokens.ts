/**
 * Token lists of the tables: cursor pages of `/v1/tokens` loaded up to a target size, refreshed in
 * the background. Live stats of the visible rows come from `useLiveStats`.
 */
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import { useDegen } from '@degen/react';
import type { TokenWithStats } from '@degen/types';
import { screenerKeys, type ListKey } from './keys';

export const PAGE_SIZE = 200;
/** Rows kept loaded for client-side filters and sorting (P12 DoD: 500 tokens at 60 fps). */
export const TABLE_TARGET = 500;
export const LIST_REFRESH_MS = 30_000;

export function useTokenList(k: ListKey, target = TABLE_TARGET, pageSize = PAGE_SIZE) {
  const { api } = useDegen();
  const q = useInfiniteQuery({
    queryKey: [...screenerKeys.list(k), pageSize],
    queryFn: ({ pageParam, signal }) =>
      api.tokens(
        {
          sort: k.sort,
          window: k.window,
          order: k.order,
          status: k.status,
          cursor: pageParam,
          limit: pageSize,
        },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    refetchInterval: LIST_REFRESH_MS,
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => {
    const seen = new Set<string>();
    const out: TokenWithStats[] = [];
    for (const p of q.data?.pages ?? [])
      for (const t of p.items) {
        const id = t.ta ?? t.denom;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(t);
      }
    return out;
  }, [q.data]);
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage, isPlaceholderData } = q;
  useEffect(() => {
    if (
      hasNextPage &&
      !isFetchingNextPage &&
      !isError &&
      !isPlaceholderData &&
      rows.length < target
    )
      void fetchNextPage();
  }, [
    hasNextPage,
    isFetchingNextPage,
    isError,
    isPlaceholderData,
    rows.length,
    target,
    fetchNextPage,
  ]);
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  return {
    rows,
    loading: q.isLoading,
    error: q.error,
    refetch: q.refetch,
    loadMore,
    hasMore: !!hasNextPage,
    switching: isPlaceholderData,
  };
}

export function useMarketStats() {
  const { api } = useDegen();
  return useQuery({
    queryKey: screenerKeys.market(),
    queryFn: ({ signal }) => api.marketStats(signal),
    refetchInterval: 15_000,
  });
}

export function useBoosts(limit = 12) {
  const { api } = useDegen();
  return useQuery({
    queryKey: screenerKeys.boosts(limit),
    queryFn: ({ signal }) => api.boosts(limit, signal),
    refetchInterval: 30_000,
  });
}

/** AMM pools of a token (after graduation). */
export function useTokenPools(ta: string | null) {
  const { api } = useDegen();
  return useQuery({
    queryKey: screenerKeys.pools(ta ?? ''),
    queryFn: ({ signal }) => api.tokenPools(ta as string, signal),
    enabled: !!ta,
    refetchInterval: 30_000,
  });
}

export function useTokenProfile(ta: string | null) {
  const { api } = useDegen();
  return useQuery({
    queryKey: screenerKeys.profile(ta ?? ''),
    queryFn: ({ signal }) => api.tokenProfile(ta as string, signal),
    enabled: !!ta,
    staleTime: 30_000,
  });
}
