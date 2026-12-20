import { useMemo } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NftItemSort } from '@degen/sdk';
import { useDegen } from '../context.tsx';
import { degenKeys } from '../keys.ts';
import { useChannel } from '../useChannel.ts';

/** NFT collection with stats and phases; refetched on `nft:{collection}` activity. */
export function useNftCollection(address: string | null | undefined) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: degenKeys.nftCollection(address ?? ''),
    queryFn: ({ signal }) => api.nftCollection(address as string, signal),
    enabled: !!address,
  });
  useChannel(address ? `nft:${address}` : null, () => {
    if (!address) return;
    void qc.invalidateQueries({ queryKey: degenKeys.nftCollection(address) });
    void qc.invalidateQueries({ queryKey: degenKeys.nftItemsOf(address) });
  });
  return { ...query, collection: query.data ?? null };
}

export interface NftItemFilters {
  listed?: boolean;
  sort?: NftItemSort;
  traits?: Record<string, string[]>;
  limit?: number;
}

/** Items of a collection with filters and pagination (sales and listings refetch it via useNftCollection). */
export function useNftItems(address: string | null | undefined, filters: NftItemFilters = {}) {
  const { api } = useDegen();
  const fKey = JSON.stringify(filters);
  const f = useMemo(() => JSON.parse(fKey) as NftItemFilters, [fKey]);
  const query = useInfiniteQuery({
    queryKey: degenKeys.nftItems(address ?? '', f),
    queryFn: ({ pageParam, signal }) =>
      api.nftItems(address as string, { ...f, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: !!address,
  });
  const items = useMemo(() => (query.data?.pages ?? []).flatMap((p) => p.items), [query.data]);
  return { ...query, items, loadMore: query.fetchNextPage, hasMore: query.hasNextPage };
}
