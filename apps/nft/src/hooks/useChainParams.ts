/** Fee parameters of x/nftlaunch and x/nftmarket, read from the chain (01 §10–§11). */
import { useDegen } from '@degen/react';
import { useQuery } from '@tanstack/react-query';
import { nftKeys } from './keys';

const STALE = 5 * 60_000;

/** `market_fee_bps` (null while loading or when the chain is unreachable). */
export function useMarketFeeBps(): number | null {
  const { client } = useDegen();
  const q = useQuery({
    queryKey: nftKeys.marketParams(),
    queryFn: () => client.getNftmarketParams(),
    staleTime: STALE,
  });
  return q.data ? q.data.marketFeeBps : null;
}

/** `mint_fee_bps` (null while loading or when the chain is unreachable). */
export function useMintFeeBps(): number | null {
  const { client } = useDegen();
  const q = useQuery({
    queryKey: nftKeys.launchParams(),
    queryFn: () => client.getNftlaunchParams(),
    staleTime: STALE,
  });
  return q.data ? q.data.mintFeeBps : null;
}
