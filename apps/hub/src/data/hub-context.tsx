/**
 * The hub's data stack: the Indexer API and WS clients from `@degen/sdk/core` plus a TanStack Query
 * client. The hub reads only; wallet code (CosmJS) is loaded on demand by `wallet.ts`, so the
 * landing page stays light (P16 §1: Lighthouse performance ≥ 90 on mobile).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  DegenApi,
  DegenSocket,
  getNetwork,
  type Network,
  type SocketStatus,
} from '@degen/sdk/core';
import type { WsChannel, WsData } from '@degen/types';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

export interface HubContextValue {
  network: Network;
  api: DegenApi;
  ws: DegenSocket;
}

const HubContext = createContext<HubContextValue | null>(null);

export interface HubProviderProps {
  children: ReactNode;
  /** Pre-built clients (tests, the SDK mock server). */
  api?: DegenApi;
  ws?: DegenSocket;
  queryClient?: QueryClient;
}

export function HubProvider({ children, api, ws, queryClient }: HubProviderProps) {
  const [value] = useState<HubContextValue>(() => {
    const network = getNetwork();
    return {
      network,
      api: api ?? new DegenApi({ network }),
      ws: ws ?? new DegenSocket({ network, batchMs: 100 }),
    };
  });
  const [qc] = useState(
    () =>
      queryClient ??
      new QueryClient({
        defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      <HubContext.Provider value={value}>{children}</HubContext.Provider>
    </QueryClientProvider>
  );
}

export function useHub(): HubContextValue {
  const v = useContext(HubContext);
  if (!v) throw new Error('useHub must be used inside <HubProvider>');
  return v;
}

/** Subscribes to a WS channel while mounted (02 §4); `null` pauses. The handler may change freely. */
export function useHubChannel<C extends WsChannel>(
  ch: C | null,
  handler: (data: WsData<C>) => void,
  onGap?: () => void,
): void {
  const { ws } = useHub();
  const h = useRef(handler);
  const g = useRef(onGap);
  useEffect(() => {
    h.current = handler;
    g.current = onGap;
  });
  useEffect(() => {
    if (!ch) return;
    return ws.subscribe(ch, (d) => h.current(d), { onGap: () => g.current?.() });
  }, [ws, ch]);
}

/** Live socket status (`idle` on the server and before the first subscription). */
export function useSocketStatus(): SocketStatus {
  const { ws } = useHub();
  return useSyncExternalStore(
    (cb) => ws.onStatus(cb),
    () => ws.status,
    () => 'idle',
  );
}
