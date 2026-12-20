/**
 * Live position of the trading wallets in one token (P13 §3): the wallet's trades folded with the
 * indexer's average-cost rules (`lib/position.ts`), plus the optimistic trades still in flight, then
 * brought to the chain balance (tokens that moved without a trade). Updates the moment a trade is
 * sent, again when the indexer reports it.
 */
import { useMemo } from 'react';
import { denomFromTA } from '@degen/sdk';
import type { Address, TokenAddress, Trade } from '@degen/types';
import {
  emptyPosition,
  foldTrades,
  reconcile,
  sumPositions,
  type PositionState,
} from '../lib/position';
import { usePendingTrades } from '../terminal/context';
import type { PendingTrade } from '../trade/pending';
import { useBalancesOf } from './balances';
import { useWalletTrades } from './my-trades';

export interface TokenPositions {
  perWallet: Map<Address, PositionState>;
  total: PositionState;
  /** confirmed trades of these wallets in the token, newest first */
  trades: Trade[];
  pending: PendingTrade[];
  loading: boolean;
}

export function useTokenPositions(
  ta: TokenAddress | null,
  addresses: readonly Address[],
): TokenPositions {
  const trades = useWalletTrades(ta ? addresses : [], ta);
  const balances = useBalancesOf(addresses);
  const allPending = usePendingTrades();
  return useMemo(() => {
    const perWallet = new Map<Address, PositionState>();
    const merged: Trade[] = [];
    const pending = ta ? allPending.filter((p) => p.ta === ta && addresses.includes(p.wallet)) : [];
    let loading = false;
    if (ta) {
      const denom = denomFromTA(ta);
      for (const a of addresses) {
        const tr = trades.get(a);
        const bal = balances.get(a);
        if (!tr || tr.loading) loading = true;
        const list = tr?.trades ?? [];
        merged.push(...list);
        const mine = pending.filter((p) => p.wallet === a);
        let state = foldTrades([...list, ...mine]);
        // only with nothing in flight and a balance read after the last trade landed
        if (mine.length === 0 && bal && tr && bal.updatedAt >= tr.updatedAt)
          state = reconcile(state, bal.of(denom));
        perWallet.set(a, state);
      }
    }
    merged.sort((x, y) => y.ts - x.ts || (x.id < y.id ? 1 : -1));
    return {
      perWallet,
      total: perWallet.size ? sumPositions([...perWallet.values()]) : emptyPosition(),
      trades: merged,
      pending,
      loading,
    };
  }, [ta, addresses, trades, balances, allPending]);
}
