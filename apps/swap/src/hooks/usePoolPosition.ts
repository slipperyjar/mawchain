/**
 * The connected wallet's position in one pool: LP balance (chain, refreshed over `wallet:{addr}`),
 * share, what it can withdraw now, its value in DEGEN and the swap fees it has earned (estimate
 * from the indexer's `add_liquidity` activity, see `estimateAccruedFees`).
 */
import { useEffect, useMemo } from 'react';
import { useActivity, useBalance, useWalletState } from '@degen/react';
import type { Pool } from '@degen/types';
import {
  depositsFromActivity,
  estimateAccruedFees,
  shareBps,
  valueInQuote,
  withdrawable,
} from '../lib/liquidity.ts';

/** Activity pages read for the fee estimate; older deposits beyond that make it partial. */
export const MAX_ACTIVITY_PAGES = 10;

export interface PoolPosition {
  shares: bigint;
  shareBps: number;
  amount0: bigint;
  amount1: bigint;
  /** whole DEGEN; null when a side has no DEGEN price */
  valueQuote: string | null;
  fees: { fee0: bigint; fee1: bigint } | null;
  /** more activity exists than was read: the estimate may miss old deposits */
  feesPartial: boolean;
  isLoading: boolean;
}

export function usePoolPosition(
  pool: Pool | null,
  decimals: { decimals0: number; decimals1: number },
  opts: { withFees?: boolean } = {},
): PoolPosition {
  const wallet = useWalletState();
  const address = wallet.account?.address ?? null;
  const balance = useBalance(pool?.lpDenom ?? undefined, pool ? address : null);
  const withFees = (opts.withFees ?? true) && !!pool && !!address;
  const activity = useActivity(withFees ? address : null, 'add_liquidity');
  const pages = activity.data?.pages.length ?? 0;

  useEffect(() => {
    if (!withFees || !activity.hasMore || activity.isFetchingNextPage) return;
    if (pages >= MAX_ACTIVITY_PAGES) return;
    void activity.loadMore();
  }, [withFees, activity.hasMore, activity.isFetchingNextPage, pages, activity]);

  const shares = BigInt(balance.balance ?? '0');
  const { decimals0, decimals1 } = decimals;
  return useMemo(() => {
    if (!pool) {
      return {
        shares: 0n,
        shareBps: 0,
        amount0: 0n,
        amount1: 0n,
        valueQuote: null,
        fees: null,
        feesPartial: false,
        isLoading: balance.isLoading,
      };
    }
    const w = withdrawable(pool, shares);
    const deposits =
      withFees && address ? depositsFromActivity(activity.activity, pool, address) : [];
    return {
      shares,
      shareBps: shareBps(shares, pool.totalShares),
      amount0: w.amount0,
      amount1: w.amount1,
      valueQuote: valueInQuote(pool, w, { decimals0, decimals1 }),
      fees: estimateAccruedFees(pool, shares, deposits),
      feesPartial: !!activity.hasMore,
      isLoading: balance.isLoading,
    };
  }, [
    pool,
    shares,
    withFees,
    address,
    activity.activity,
    activity.hasMore,
    decimals0,
    decimals1,
    balance.isLoading,
  ]);
}
