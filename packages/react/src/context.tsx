/**
 * DegenProvider: one SDK stack per app (P05 §2) — network config, Indexer API and WS clients, chain
 * client, router, cached name service, TanStack Query client and the connected wallet.
 *
 * Hooks never draw anything (no toasts): they return state, `@degen/ui` renders it.
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  DegenApi,
  DegenClient,
  DegenSocket,
  NameService,
  Router,
  connectWallet,
  fallbackResolver,
  getNetwork,
  WalletError,
  type ConnectOptions,
  type Network,
  type Signer,
  type WalletAccount,
  type WalletKind,
} from '@degen/sdk';
import type { DegenEnv } from '@degen/config';
import type { AppId } from '@degen/types';

export type WalletStatus = 'disconnected' | 'connecting' | 'connected';

export interface WalletState {
  status: WalletStatus;
  kind: WalletKind | null;
  account: WalletAccount | null;
  signer: Signer | null;
  error: Error | null;
}

const DISCONNECTED: WalletState = {
  status: 'disconnected',
  kind: null,
  account: null,
  signer: null,
  error: null,
};
const LAST_WALLET_KEY = 'degen:last-wallet';

/** Tiny external store for the wallet, read with useSyncExternalStore. */
export class WalletStore {
  private state: WalletState = DISCONNECTED;
  private readonly listeners = new Set<() => void>();
  private offAccount: (() => void) | null = null;
  private connectSeq = 0;

  constructor(private readonly ctx: () => Pick<DegenContextValue, 'client' | 'appId' | 'ws'>) {}

  get = (): WalletState => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  private set(next: WalletState): void {
    this.state = next;
    for (const cb of this.listeners) cb();
  }

  /** Uses an already-built signer (trading wallet, bot, tests). */
  async use(signer: Signer): Promise<WalletAccount> {
    const seq = ++this.connectSeq;
    this.offAccount?.();
    const account = await signer.getAccount();
    if (seq !== this.connectSeq) return account;
    this.offAccount = signer.on('accountChanged', () => {
      void signer.getAccount().then((a) => {
        if (this.state.signer === signer) this.set({ ...this.state, account: a });
      });
    });
    this.set({ status: 'connected', kind: signer.kind, account, signer, error: null });
    return account;
  }

  async connect(
    kind: WalletKind,
    opts: Omit<ConnectOptions, 'client'> = {},
  ): Promise<WalletAccount> {
    const seq = ++this.connectSeq;
    this.set({ ...DISCONNECTED, status: 'connecting', kind });
    try {
      const { client, appId, ws } = this.ctx();
      const signer = await connectWallet(kind, { client, appId, watcher: ws, ...opts });
      if (seq !== this.connectSeq)
        throw new WalletError('SUPERSEDED', 'another connection attempt started');
      const account = await this.use(signer);
      if (kind !== 'local') safeStorage()?.setItem(LAST_WALLET_KEY, kind);
      return account;
    } catch (e) {
      if (seq === this.connectSeq)
        this.set({ ...DISCONNECTED, error: e instanceof Error ? e : new Error(String(e)) });
      throw e;
    }
  }

  async disconnect(): Promise<void> {
    ++this.connectSeq;
    const signer = this.state.signer;
    this.offAccount?.();
    this.offAccount = null;
    safeStorage()?.removeItem(LAST_WALLET_KEY);
    this.set(DISCONNECTED);
    await signer?.disconnect().catch(() => undefined);
  }

  lastKind(): WalletKind | null {
    const v = safeStorage()?.getItem(LAST_WALLET_KEY);
    return v === 'degen' || v === 'keplr' || v === 'leap' ? v : null;
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export interface DegenContextValue {
  network: Network;
  appId: AppId | undefined;
  api: DegenApi;
  ws: DegenSocket;
  client: DegenClient;
  router: Router;
  names: NameService;
  wallet: WalletStore;
}

const DegenContext = createContext<DegenContextValue | null>(null);

export interface DegenProviderProps {
  children: ReactNode;
  /** Environment or a resolved network (default: the current env of @degen/config). */
  network?: Network | DegenEnv;
  /** App tag of every tx memo (02 §1.6). */
  appId?: AppId;
  /** Pre-built clients (tests, the mock server, SSR). Built from `network` when omitted. */
  api?: DegenApi;
  ws?: DegenSocket;
  client?: DegenClient;
  /** Custom router (another RouterSource, tests). Default: over the chain client. */
  router?: Router;
  /** Your QueryClient; one with sane defaults is created otherwise. */
  queryClient?: QueryClient;
  /** A signer to start connected with (trading wallet, bot, tests). */
  signer?: Signer;
  /** Reconnect the last browser wallet (degen, keplr, leap) on mount. Default false. */
  autoConnect?: boolean;
}

export function DegenProvider(props: DegenProviderProps) {
  const { children, network, appId, signer, autoConnect = false } = props;
  const ownQueryClient = useRef<QueryClient | null>(null);
  const queryClient =
    props.queryClient ??
    (ownQueryClient.current ??= new QueryClient({
      defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } },
    }));

  const value = useMemo<DegenContextValue>(() => {
    const net = typeof network === 'object' ? network : getNetwork(network);
    const api = props.api ?? new DegenApi({ network: net });
    const ws = props.ws ?? new DegenSocket({ network: net, batchMs: 50 });
    const client = props.client ?? new DegenClient({ network: net });
    const names = new NameService(fallbackResolver(api.nameResolver(), client.nameResolver()));
    const ctx: DegenContextValue = {
      network: net,
      appId,
      api,
      ws,
      client,
      router: props.router ?? new Router(client.routerSource()),
      names,
      wallet: null as unknown as WalletStore,
    };
    ctx.wallet = new WalletStore(() => ctx);
    return ctx;
    // Clients are created once per network/app; pass memoized instances to replace them.
  }, [network, appId, props.api, props.ws, props.client, props.router]);

  useEffect(() => {
    if (signer) void value.wallet.use(signer);
  }, [signer, value]);

  useEffect(() => {
    if (!autoConnect || signer) return;
    const last = value.wallet.lastKind();
    if (last) value.wallet.connect(last).catch(() => undefined);
  }, [autoConnect, signer, value]);

  // Our own socket: close it when the provider goes away. A socket passed in belongs to the caller.
  // `close()` is final, so it waits one task: React StrictMode (dev) unmounts and remounts every
  // effect right away, and closing on that first cleanup left the app without a live socket.
  const ownSocket = useRef<DegenSocket | null>(null);
  useEffect(() => {
    if (props.ws) return;
    const ws = value.ws;
    ownSocket.current = ws;
    return () => {
      if (ownSocket.current === ws) ownSocket.current = null;
      setTimeout(() => {
        if (ownSocket.current !== ws) ws.close();
      }, 0);
    };
  }, [value, props.ws]);

  return (
    <QueryClientProvider client={queryClient}>
      <DegenContext.Provider value={value}>{children}</DegenContext.Provider>
    </QueryClientProvider>
  );
}

/** The SDK stack of the nearest DegenProvider. */
export function useDegen(): DegenContextValue {
  const v = useContext(DegenContext);
  if (!v) throw new Error('useDegen must be used inside <DegenProvider>');
  return v;
}

/** Current wallet state (re-renders on connect, disconnect and account changes). */
export function useWalletState(): WalletState {
  const { wallet } = useDegen();
  return useSyncExternalStore(wallet.subscribe, wallet.get, wallet.get);
}
