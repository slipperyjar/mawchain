/**
 * Trades of the trading wallets (P13 §3, §5): REST history per wallet (`GET /wallets/:addr/trades`)
 * plus the live `trades:wallet:{addr}` stream. A live trade confirms the optimistic one with the same
 * tx hash (the latency budget's "included → UI" ends here), lands in the per-token and all-token
 * caches, and refreshes the wallet's balances.
 */
import { useEffect, useMemo } from 'react';
import {
  useQueries,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { degenKeys } from '@degen/react';
import type { DegenApi } from '@degen/sdk';
import type { Address, TokenAddress, Trade } from '@degen/types';
import { useTerminal } from '../terminal/context';

/** Pages of 200 read per wallet and token (1000 trades); older trades are left out. */
export const MAX_TRADE_PAGES = 5;
const PAGE = 200;
const ALL = '*';

export const myTradesKey = (address: Address, ta: TokenAddress | null) =>
  ['trade', 'wallet-trades', address, ta ?? ALL] as const;

export async function fetchWalletTrades(
  api: Pick<DegenApi, 'walletTrades'>,
  address: Address,
  ta: TokenAddress | null,
  signal?: AbortSignal,
): Promise<Trade[]> {
  const out: Trade[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_TRADE_PAGES; i++) {
    const page = await api.walletTrades(
      address,
      { ta: ta ?? undefined, cursor, limit: PAGE },
      signal,
    );
    out.push(...page.items);
    if (!page.next) break;
    cursor = page.next;
  }
  return out;
}

/** Newest-first insert with de-duplication by id. */
export function insertTrade(list: readonly Trade[] | undefined, t: Trade): Trade[] | undefined {
  if (!list) return list;
  if (list.some((x) => x.id === t.id)) return list as Trade[];
  return [t, ...list];
}

export function pushLiveTrade(qc: QueryClient, address: Address, t: Trade): void {
  qc.setQueryData<Trade[]>(myTradesKey(address, t.ta), (prev) => insertTrade(prev, t));
  qc.setQueryData<Trade[]>(myTradesKey(address, null), (prev) => insertTrade(prev, t));
}

export interface WalletTrades {
  trades: Trade[] | null;
  updatedAt: number;
  loading: boolean;
  error: Error | null;
}

const combine = (results: Array<UseQueryResult<Trade[]>>): WalletTrades[] =>
  results.map((r) => ({
    trades: r.data ?? null,
    updatedAt: r.dataUpdatedAt,
    loading: r.isLoading,
    error: r.error,
  }));

/** Trades of each address (for one token, or all with `ta = null`), by address. */
export function useWalletTrades(
  addresses: readonly Address[],
  ta: TokenAddress | null,
): Map<Address, WalletTrades> {
  const { api } = useTerminal();
  const views = useQueries({
    queries: addresses.map((a) => ({
      queryKey: myTradesKey(a, ta),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchWalletTrades(api, a, ta, signal),
      staleTime: 60_000,
    })),
    combine,
  });
  const key = addresses.join('|');
  return useMemo(() => {
    const m = new Map<Address, WalletTrades>();
    (key ? key.split('|') : []).forEach((a, i) => {
      const v = views[i];
      if (v) m.set(a, v);
    });
    return m;
  }, [key, views]);
}

/** Mounted once in the shell: the live trades of every trading wallet. */
export function useMyTradeFeed(addresses: readonly Address[]): void {
  const t = useTerminal();
  const qc = useQueryClient();
  const key = addresses.join('|');
  useEffect(() => {
    const offs = (key ? key.split('|') : []).map((address) =>
      t.ws.subscribe(`trades:wallet:${address}`, (trade) => {
        pushLiveTrade(qc, address, trade);
        for (const p of t.pending.confirm(trade.txHash)) t.latency.mark(p.sampleId, 'ui');
        t.refreshBalances(address);
        void qc.invalidateQueries({ queryKey: degenKeys.portfolio(address) });
      }),
    );
    return () => {
      for (const off of offs) off();
    };
  }, [key, t, qc]);
}
