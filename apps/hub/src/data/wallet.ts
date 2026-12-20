/**
 * The hub's wallet: read-only use (the Get started checklist and the wallet button). CosmJS and the
 * adapters are imported on demand, so the landing page ships without them; a returning user is
 * reconnected after the page is idle. Keys never leave the wallet (00 §3.2).
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { WalletKind } from '@degen/sdk/wallet';
import type { Network } from '@degen/sdk/core';

export type HubWalletKind = Exclude<WalletKind, 'local'>;

export interface HubWalletState {
  status: 'disconnected' | 'connecting' | 'connected';
  kind: HubWalletKind | null;
  address: string | null;
  name: string | null;
  error: string | null;
}

/** Same key as `@degen/react` (DegenProvider autoConnect), so every app agrees on "last wallet". */
export const LAST_WALLET_KEY = 'degen:last-wallet';

const IDLE: HubWalletState = {
  status: 'disconnected',
  kind: null,
  address: null,
  name: null,
  error: null,
};

interface SignerLike {
  getAccount(): Promise<{ address: string; name: string | null }>;
  disconnect(): Promise<void>;
  on(event: 'accountChanged', cb: () => void): () => void;
}

export type Connector = (kind: HubWalletKind, network: Network) => Promise<SignerLike>;

/** Default connector: loads `@degen/sdk/wallet` + `@degen/sdk/client` as a separate chunk. */
export const lazyConnector: Connector = async (kind, network) => {
  const [{ connectWallet }, { DegenClient }] = await Promise.all([
    import('@degen/sdk/wallet'),
    import('@degen/sdk/client'),
  ]);
  return connectWallet(kind, { client: new DegenClient({ network }), appId: undefined });
};

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export class HubWallet {
  private state: HubWalletState = IDLE;
  private readonly listeners = new Set<() => void>();
  private signer: SignerLike | null = null;
  private offAccount: (() => void) | null = null;
  private seq = 0;

  constructor(
    private readonly network: Network,
    private readonly connector: Connector = lazyConnector,
  ) {}

  get = (): HubWalletState => this.state;
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  private set(s: HubWalletState) {
    this.state = s;
    this.listeners.forEach((cb) => cb());
  }

  async connect(kind: HubWalletKind): Promise<void> {
    const seq = ++this.seq;
    this.set({ ...IDLE, status: 'connecting', kind });
    try {
      const signer = await this.connector(kind, this.network);
      const acc = await signer.getAccount();
      if (seq !== this.seq) return;
      this.offAccount?.();
      this.signer = signer;
      this.offAccount = signer.on('accountChanged', () => {
        void signer.getAccount().then((a) => {
          if (this.signer === signer)
            this.set({ ...this.state, address: a.address, name: a.name ?? null });
        });
      });
      storage()?.setItem(LAST_WALLET_KEY, kind);
      this.set({
        status: 'connected',
        kind,
        address: acc.address,
        name: acc.name ?? null,
        error: null,
      });
    } catch (e) {
      if (seq !== this.seq) return;
      this.set({ ...IDLE, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }

  async disconnect(): Promise<void> {
    ++this.seq;
    const s = this.signer;
    this.offAccount?.();
    this.offAccount = null;
    this.signer = null;
    storage()?.removeItem(LAST_WALLET_KEY);
    this.set(IDLE);
    await s?.disconnect().catch(() => undefined);
  }

  lastKind(): HubWalletKind | null {
    const v = storage()?.getItem(LAST_WALLET_KEY);
    return v === 'degen' || v === 'keplr' || v === 'leap' ? v : null;
  }
}

export function useHubWalletState(wallet: HubWallet): HubWalletState {
  return useSyncExternalStore(wallet.subscribe, wallet.get, () => IDLE);
}

/** Reconnects the last wallet once the page is idle (never blocks the first paint). */
export function useAutoReconnect(wallet: HubWallet): void {
  useEffect(() => {
    const kind = wallet.lastKind();
    if (!kind) return;
    const run = () => void wallet.connect(kind).catch(() => undefined);
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(run, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(run, 1500);
    return () => clearTimeout(t);
  }, [wallet]);
}
