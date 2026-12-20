/**
 * Direct chain reads the swap screens need besides the indexer: x/amm params (fee tiers, creation
 * fee), the pre-sign re-check source and LP balances.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDegen } from '@degen/react';
import type { DegenClient } from '@degen/sdk';
import type { RecheckSource } from '../lib/recheck.ts';

export interface AmmParamsView {
  allowedFeeTiers: number[];
  poolCreationFee: { denom: string; amount: string } | null;
  maxHops: number;
  protocolFeeShareBps: number;
}

/** x/amm params (01 §7), cached for a minute. */
export function useAmmParams() {
  const { client } = useDegen();
  const query = useQuery({
    queryKey: ['swap', 'ammParams'],
    staleTime: 60_000,
    queryFn: async (): Promise<AmmParamsView> => {
      const p = await client.getAmmParams();
      return {
        allowedFeeTiers: [...p.allowedFeeTiers].sort((a, b) => a - b),
        poolCreationFee: p.poolCreationFee
          ? { denom: p.poolCreationFee.denom, amount: p.poolCreationFee.amount }
          : null,
        maxHops: p.maxHops,
        protocolFeeShareBps: p.protocolFeeShareBps,
      };
    },
  });
  return { ...query, params: query.data ?? null };
}

/** Re-check source over the chain REST: fresh pool and curve state, router params. */
export function recheckSource(client: DegenClient): RecheckSource {
  const router = client.routerSource();
  return {
    getCurve: (ta) => router.getCurve(ta),
    params: () => client.routerParams(),
    getPool: async (id) => {
      const p = await client.getPool(id);
      return p
        ? {
            id: Number(p.id),
            denom0: p.denom0,
            denom1: p.denom1,
            reserve0: p.reserve0,
            reserve1: p.reserve1,
            feeBps: p.feeBps,
          }
        : null;
    },
  };
}

export function useRecheckSource(): RecheckSource {
  const { client } = useDegen();
  return useMemo(() => recheckSource(client), [client]);
}
