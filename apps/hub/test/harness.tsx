import { QueryClient } from '@tanstack/react-query';
import { DegenSocket, getNetwork, type DegenApi } from '@degen/sdk/core';
import type { NameRecord, NetworkStatus, Portfolio } from '@degen/types';
import type { ReactNode } from 'react';
import { HubProvider } from '../src/data/hub-context.tsx';
import { HubWallet, type Connector } from '../src/data/wallet.ts';
import { HubShell } from '../src/shell/HubShell.tsx';

/** A WebSocket that never opens: the hub must render from REST alone. */
class SilentSocket {
  readyState = 0;
  onopen = null;
  onclose = null;
  onerror = null;
  onmessage = null;
  send() {}
  close() {}
}

export interface FakeChain {
  native: string;
  trades: number;
  created: number;
  names: NameRecord[];
}

export const STATUS: NetworkStatus = {
  chainId: 'degen-local-1',
  height: 4321,
  blockTimeMs: 800,
  tps1m: 2,
  validators: 1,
  bondedPct: '67.5',
  indexerLagBlocks: 0,
  paused: { bridge: false },
};

/** Only the endpoints the components under test read; everything else fails loudly. */
export function fakeApi(chain: FakeChain): DegenApi {
  const api = {
    status: async () => STATUS,
    search: async () => [],
    portfolio: async (address: string): Promise<Portfolio> => ({
      address,
      name: null,
      native: chain.native,
      positions: [],
      totals: { valueQuote: '0', realizedPnlQuote: '0', unrealizedPnlQuote: '0' },
    }),
    walletTrades: async () => ({
      items: Array.from({ length: chain.trades }, () => ({})),
      next: null,
    }),
    created: async () => Array.from({ length: chain.created }, () => ({})),
    namesByOwner: async () => chain.names,
  };
  return new Proxy(api, {
    get(target, key) {
      if (key in target) return target[key as keyof typeof target];
      if (typeof key === 'symbol' || key === 'then') return undefined;
      throw new Error(`fakeApi: unexpected call to ${String(key)}`);
    },
  }) as unknown as DegenApi;
}

export function fakeWallet(address = 'maw1testaddressxxxxxxxxxxxxxxxxxxxxxxxx'): {
  wallet: HubWallet;
  connector: Connector;
} {
  const connector: Connector = async () => ({
    getAccount: async () => ({ address, name: null }),
    disconnect: async () => undefined,
    on: () => () => undefined,
  });
  return { wallet: new HubWallet(getNetwork('local'), connector), connector };
}

export function Harness({
  chain,
  wallet,
  children,
}: {
  chain: FakeChain;
  wallet: HubWallet;
  children: ReactNode;
}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ws = new DegenSocket({ network: 'local', WebSocket: SilentSocket as never });
  return (
    <HubProvider api={fakeApi(chain)} ws={ws} queryClient={qc}>
      <HubShell page="home" wallet={wallet}>
        {children}
      </HubShell>
    </HubProvider>
  );
}
