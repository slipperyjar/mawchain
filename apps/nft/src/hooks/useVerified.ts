/** Verified collections (curated list, 02 §3 `verified=1`), the reference of the imitation check. */
import { useDegen } from '@degen/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { findImitation, type VerifiedCollection } from '../lib/lookalike';
import { nftKeys } from './keys';

export function useVerifiedCollections(): VerifiedCollection[] {
  const { api } = useDegen();
  const q = useQuery({
    queryKey: nftKeys.verified(),
    queryFn: ({ signal }) => api.nftCollections({ verified: true, limit: 200 }, signal),
    staleTime: 10 * 60_000,
  });
  return useMemo(
    () =>
      (q.data?.items ?? []).map((c) => ({ address: c.address, name: c.name, symbol: c.symbol })),
    [q.data],
  );
}

/** The verified collection `c` reads like, or null. */
export function useImitation(
  c: { address: string; name: string; symbol: string; verified: boolean } | null,
): VerifiedCollection | null {
  const verified = useVerifiedCollections();
  return useMemo(() => (c ? findImitation(c, verified) : null), [c, verified]);
}
