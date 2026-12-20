/**
 * Chain balances of the trading wallets (all denoms), kept warm for one-click trades: the engine
 * reads them from the query cache without a round trip. Refetched when `wallet:{addr}` reports
 * activity and after every included trade.
 */
import { useEffect, useMemo } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { degenKeys } from '@degen/react';
import type { Coin } from '@degen/sdk';
import type { Address } from '@degen/types';
import { useTerminal } from '../terminal/context';

const STALE_MS = 5_000;

export interface WalletBalances {
  coins: Coin[] | null;
  /** ms of the last successful fetch (0 = never) */
  updatedAt: number;
  of: (denom: string) => bigint | null;
}

function view(q: UseQueryResult<Coin[]>): WalletBalances {
  const coins = q.data ?? null;
  return {
    coins,
    updatedAt: q.dataUpdatedAt,
    of: (denom) => {
      if (!coins) return null;
      const c = coins.find((x) => x.denom === denom);
      return c ? BigInt(c.amount) : 0n;
    },
  };
}

const combine = (results: Array<UseQueryResult<Coin[]>>): WalletBalances[] => results.map(view);

/** Balances of several addresses, by address. */
export function useBalancesOf(addresses: readonly Address[]): Map<Address, WalletBalances> {
  const { client } = useTerminal();
  const views = useQueries({
    queries: addresses.map((a) => ({
      queryKey: degenKeys.balances(a),
      queryFn: () => client.getBalances(a),
      staleTime: STALE_MS,
    })),
    combine,
  });
  const key = addresses.join('|');
  return useMemo(() => {
    const m = new Map<Address, WalletBalances>();
    (key ? key.split('|') : []).forEach((a, i) => {
      const v = views[i];
      if (v) m.set(a, v);
    });
    return m;
  }, [key, views]);
}

/** Mounted once in the shell: `wallet:{addr}` activity of a trading wallet refetches its balances. */
export function useBalanceInvalidation(addresses: readonly Address[]): void {
  const { ws, refreshBalances } = useTerminal();
  const key = addresses.join('|');
  useEffect(() => {
    const offs = (key ? key.split('|') : []).map((a) =>
      ws.subscribe(`wallet:${a}`, () => refreshBalances(a)),
    );
    return () => {
      for (const off of offs) off();
    };
  }, [key, ws, refreshBalances]);
}
