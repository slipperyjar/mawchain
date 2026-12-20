/**
 * React access to the terminal runtime: the instance, and external-store hooks for the trading
 * wallets, the optimistic trades and the latency log.
 */
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { Address } from '@degen/types';
import type { PendingTrade } from '../trade/pending';
import type { TradingState } from '../trade/wallets';
import type { Terminal } from './runtime';

const TerminalContext = createContext<Terminal | null>(null);

export function TerminalProvider({ value, children }: { value: Terminal; children: ReactNode }) {
  return <TerminalContext.Provider value={value}>{children}</TerminalContext.Provider>;
}

export function useTerminal(): Terminal {
  const t = useContext(TerminalContext);
  if (!t) throw new Error('useTerminal must be used inside <TerminalProvider>');
  return t;
}

/** Trading wallet state (status, list, active, multi selection, auto-lock). */
export function useTrading(): TradingState {
  const { wallets } = useTerminal();
  return useSyncExternalStore(wallets.subscribe, wallets.get, wallets.get);
}

export function usePendingTrades(): readonly PendingTrade[] {
  const { pending } = useTerminal();
  return useSyncExternalStore(pending.subscribe, pending.getAll, pending.getAll);
}

/** Re-renders on every latency sample change; read the log from `useTerminal().latency`. */
export function useLatencyVersion(): number {
  const { latency } = useTerminal();
  return useSyncExternalStore(latency.subscribe, latency.getVersion, latency.getVersion);
}

/** Addresses of every trading wallet (locked or not), stable while the list is the same. */
export function useTradingAddresses(): Address[] {
  const { wallets } = useTrading();
  const key = wallets.map((w) => w.address).join('|');
  return useMemo(() => (key ? key.split('|') : []), [key]);
}

/** Addresses the next trade runs on (active wallet, or the multi selection). */
export function useSelectedAddresses(): Address[] {
  const st = useTrading();
  const ids = st.multi ? st.multiIds : st.activeId ? [st.activeId] : [];
  const key = st.wallets
    .filter((w) => ids.includes(w.id))
    .map((w) => w.address)
    .join('|');
  return useMemo(() => (key ? key.split('|') : []), [key]);
}
