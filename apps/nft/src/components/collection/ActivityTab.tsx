/** Collection activity with a kind filter, paged by cursor (02 §3). */
import { useDegen } from '@degen/react';
import type { NftActivity } from '@degen/types';
import { SegmentedControl } from '@degen/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { nftKeys } from '../../hooks/keys';
import { ActivityTable } from '../ActivityTable';

type Kind = NftActivity['kind'] | 'all';
const KINDS: Array<{ value: Kind; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'sale', label: 'Sales' },
  { value: 'list', label: 'Listings' },
  { value: 'offer', label: 'Offers' },
  { value: 'mint', label: 'Mints' },
  { value: 'transfer', label: 'Transfers' },
];

export function ActivityTab({ address, nftId }: { address: string; nftId?: string }) {
  const { api } = useDegen();
  const [kind, setKind] = useState<Kind>('all');
  const q = useInfiniteQuery({
    queryKey: [...nftKeys.activity(address, kind === 'all' ? null : kind), nftId ?? null],
    queryFn: ({ pageParam, signal }) =>
      api.nftActivity(
        address,
        { cursor: pageParam, limit: 50, kind: kind === 'all' ? undefined : kind, nftId },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    refetchInterval: 30_000,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.items), [q.data]);
  return (
    <div className="grid gap-3">
      <SegmentedControl
        label="Event kind"
        size="sm"
        options={KINDS}
        value={kind}
        onChange={setKind}
      />
      <ActivityTable
        rows={rows}
        loading={q.isLoading}
        error={q.isError}
        onRetry={() => void q.refetch()}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      />
    </div>
  );
}
