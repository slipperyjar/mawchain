/**
 * The curve as the chain stores it (x/launchpad `curves/{ta}`): the fixed `initial_real_token`
 * the sell quote needs, the creator fees not claimed yet, the graduation pool. The trade panel
 * reads it again right before signing (P11 §3).
 */
import { useDegen } from '@degen/react';
import { useQuery } from '@tanstack/react-query';

export interface ChainCurve {
  creator: string;
  vQuote: string;
  vToken: string;
  rQuote: string;
  rToken: string;
  complete: boolean;
  initialRealToken: string;
  creatorFeesAccrued: string;
  graduatedPoolId: number | null;
}

export const chainCurveKey = (ta: string) => ['pump', 'chain-curve', ta] as const;

export function useChainCurve(ta: string | null) {
  const { client } = useDegen();
  const q = useQuery({
    queryKey: chainCurveKey(ta ?? ''),
    queryFn: async (): Promise<ChainCurve | null> => {
      const r = await client.getCurve(ta as string);
      if (!r) return null;
      const c = r.curve;
      const pool = Number(c.graduatedPoolId);
      return {
        creator: c.creator,
        vQuote: c.vQuote,
        vToken: c.vToken,
        rQuote: c.rQuote,
        rToken: c.rToken,
        complete: c.complete,
        initialRealToken: c.initialRealToken,
        creatorFeesAccrued: c.creatorFeesAccrued,
        graduatedPoolId: pool > 0 ? pool : null,
      };
    },
    enabled: !!ta,
    refetchInterval: 15_000,
  });
  return { ...q, curve: q.data ?? null };
}
