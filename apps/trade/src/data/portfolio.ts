/** Indexer portfolios (positions with PnL, 02 §3) of several addresses, kept fresh by `wallet:{addr}`. */
import { useMemo } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { degenKeys } from '@degen/react';
import type { Address, Portfolio } from '@degen/types';
import { useTerminal } from '../terminal/context';

export interface PortfolioView {
  portfolio: Portfolio | null;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
}

const combine = (results: Array<UseQueryResult<Portfolio>>): PortfolioView[] =>
  results.map((r) => ({
    portfolio: r.data ?? null,
    loading: r.isLoading,
    error: r.error,
    refetch: () => void r.refetch(),
  }));

export function usePortfolios(
  addresses: readonly Address[],
  refetchIntervalMs?: number,
): Map<Address, PortfolioView> {
  const { api } = useTerminal();
  const views = useQueries({
    queries: addresses.map((a) => ({
      queryKey: degenKeys.portfolio(a),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.portfolio(a, signal),
      refetchInterval: refetchIntervalMs,
    })),
    combine,
  });
  const key = addresses.join('|');
  return useMemo(() => {
    const m = new Map<Address, PortfolioView>();
    (key ? key.split('|') : []).forEach((a, i) => {
      const v = views[i];
      if (v) m.set(a, v);
    });
    return m;
  }, [key, views]);
}
