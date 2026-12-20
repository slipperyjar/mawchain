/**
 * The terminal's SDK stack and trading runtime, built once per tab (P13 §1, §5):
 *
 * - one indexer socket with 100 ms delivery batching (§5), shared with `@degen/react`;
 * - the router over `FastRouterSource` (warm curve and pool state from the live stream);
 * - the trading wallets (vault in IndexedDB, keys in memory while unlocked), the trade engine, the
 *   optimistic trade list and the latency log;
 * - the latest block height (`blocks`) for the latency budget in blocks.
 *
 * The main browser wallet (deposits, ADR-036 session) stays in `DegenProvider`.
 */
import { DENOM } from '@degen/config';
import {
  DegenApi,
  DegenClient,
  DegenSocket,
  Router,
  getNetwork,
  type Coin,
  type Network,
} from '@degen/sdk';
import { degenKeys } from '@degen/react';
import type { Address, AppId } from '@degen/types';
import { QueryClient } from '@tanstack/react-query';
import { storage } from '../lib/storage';
import { TradeEngine } from '../trade/engine';
import { FastRouterSource } from '../trade/fast-source';
import { LatencyLog } from '../trade/latency';
import { PendingTrades } from '../trade/pending';
import { TradingWallets } from '../trade/wallets';
import { IndexedDbStore, type KeyValueStore } from '../vault/kv';
import { TradingVault } from '../vault/vault';
import { useSettings } from '../state/settings';

export const APP_ID: AppId = 'trade';
/** WS delivery batching of the terminal (P13 §5). */
export const WS_BATCH_MS = 100;
const VAULT_DB = 'degen-trade';

export interface Terminal {
  network: Network;
  api: DegenApi;
  ws: DegenSocket;
  client: DegenClient;
  router: Router;
  source: FastRouterSource;
  queryClient: QueryClient;
  wallets: TradingWallets;
  engine: TradeEngine;
  pending: PendingTrades;
  latency: LatencyLog;
  /** latest block height seen on the `blocks` channel */
  height: () => number | null;
  /** cached chain balance of a trading wallet (null = not loaded) */
  balanceOf: (address: Address, denom: string) => bigint | null;
  refreshBalances: (address: Address) => void;
  dispose: () => void;
}

export interface TerminalOptions {
  network?: Network;
  api?: DegenApi;
  ws?: DegenSocket;
  client?: DegenClient;
  vaultStore?: KeyValueStore;
  queryClient?: QueryClient;
}

export function createTerminal(opts: TerminalOptions = {}): Terminal {
  const network = opts.network ?? getNetwork();
  const api = opts.api ?? new DegenApi({ network });
  const ws = opts.ws ?? new DegenSocket({ network, batchMs: WS_BATCH_MS });
  const client = opts.client ?? new DegenClient({ network });
  const source = new FastRouterSource(client);
  // router params up front: Pulse cards then quote with no network on the first click
  void source.getParams().catch(() => undefined);
  const router = new Router(source);
  const queryClient =
    opts.queryClient ??
    new QueryClient({
      defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } },
    });
  const pending = new PendingTrades();
  const latency = new LatencyLog();
  const vault = new TradingVault(opts.vaultStore ?? new IndexedDbStore(VAULT_DB));
  const wallets = new TradingWallets(vault, {
    client,
    watcher: ws,
    appId: APP_ID,
    storage: storage(),
  });

  let height: number | null = null;
  const offBlocks = ws.subscribe('blocks', (b) => {
    height = b.height;
  });

  const balanceOf = (address: Address, denom: string): bigint | null => {
    const coins = queryClient.getQueryData<Coin[]>(degenKeys.balances(address));
    if (!coins) return null;
    const c = coins.find((x) => x.denom === denom);
    return c ? BigInt(c.amount) : 0n;
  };
  const refreshBalances = (address: Address) => {
    void queryClient.invalidateQueries({ queryKey: degenKeys.balances(address) });
    void queryClient.invalidateQueries({ queryKey: degenKeys.balancesOf(address) });
  };

  const engine = new TradeEngine({
    router,
    source,
    pending,
    latency,
    balanceOf,
    balanceUpdatedAt: (address) =>
      queryClient.getQueryState(degenKeys.balances(address))?.dataUpdatedAt ?? 0,
    fetchBalance: async (address, denom) => BigInt(await client.getBalance(address, denom)),
    slippage: () => {
      const t = useSettings.getState().terminal;
      return { curveBps: t.slippageBps, poolBps: t.slippagePoolBps };
    },
    heightNow: () => height,
    onIncluded: (address) => {
      refreshBalances(address);
      void queryClient.invalidateQueries({ queryKey: degenKeys.portfolio(address) });
    },
  });

  return {
    network,
    api,
    ws,
    client,
    router,
    source,
    queryClient,
    wallets,
    engine,
    pending,
    latency,
    height: () => height,
    balanceOf,
    refreshBalances,
    dispose: () => {
      offBlocks();
      pending.dispose();
      wallets.dispose();
    },
  };
}

/** udegen of a trading wallet from the cache (0 when loaded and absent). */
export function nativeOf(t: Pick<Terminal, 'balanceOf'>, address: Address): bigint | null {
  return t.balanceOf(address, DENOM.base);
}
