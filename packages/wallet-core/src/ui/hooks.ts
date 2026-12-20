import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { degenKeys, useDegen } from '@degen/react';

export const CHAIN_POLL_MS = 8_000;

/**
 * Balances refresh on `wallet:{addr}` WS activity from the indexer. When the socket is not open
 * (indexer down, custom node, localnet without the stack) they are polled from the chain instead.
 */
export function useChainPolling(address: string | null | undefined, everyMs = CHAIN_POLL_MS): void {
  const qc = useQueryClient();
  const { ws } = useDegen();
  useEffect(() => {
    if (!address) return;
    const t = setInterval(() => {
      if (ws.status === 'open') return;
      void qc.invalidateQueries({ queryKey: degenKeys.balancesOf(address) });
      void qc.invalidateQueries({ queryKey: degenKeys.balances(address) });
    }, everyMs);
    return () => clearInterval(t);
  }, [address, everyMs, qc, ws]);
}
