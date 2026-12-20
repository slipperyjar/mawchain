/**
 * Trading wallets of this tab (P13 §1): the vault in IndexedDB plus, while unlocked, one in-memory
 * signer and TxManager per wallet. The TxManager keeps the account sequence locally and takes gas from
 * a cache shared by all wallets (seeded with the P02 ceilings), so a trade signs without simulate and
 * without waiting for the previous one to land. Keys live only in this object: a reload, `lock()` or
 * the auto-lock drops them.
 *
 * Non-secret preferences (active wallet, multi-wallet selection, auto-lock minutes) are kept in
 * localStorage.
 */
import { GasCache, LocalSigner, TxManager, type DegenClient, type TxWatcher } from '@degen/sdk';
import type { Address, AppId } from '@degen/types';
import { AutoLock, DEFAULT_AUTOLOCK_MIN } from '../vault/autolock';
import { VaultError, type TradingVault, type UnlockedKey, type WalletMeta } from '../vault/vault';

export type TradingStatus = 'loading' | 'empty' | 'locked' | 'unlocked' | 'unavailable';

export interface TradingWallet {
  meta: WalletMeta;
  address: Address;
  tx: TxManager;
}

export interface TradingState {
  status: TradingStatus;
  wallets: WalletMeta[];
  activeId: string | null;
  /** multi-wallet mode: buys are split across `multiIds`, sells run on each of them */
  multi: boolean;
  multiIds: string[];
  autolockMin: number;
  error: string | null;
  /** bumps when the session changes (unlock, lock, wallet added) */
  sessionSeq: number;
}

export interface TradingDeps {
  client: DegenClient;
  watcher?: TxWatcher;
  appId?: AppId;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const PREFS_KEY = 'degen:trade:wallet-prefs';

interface Prefs {
  activeId: string | null;
  multi: boolean;
  multiIds: string[];
  autolockMin: number;
}

function readPrefs(storage: TradingDeps['storage']): Prefs {
  const def: Prefs = {
    activeId: null,
    multi: false,
    multiIds: [],
    autolockMin: DEFAULT_AUTOLOCK_MIN,
  };
  try {
    const raw = storage?.getItem(PREFS_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<Prefs>;
    return {
      activeId: typeof p.activeId === 'string' ? p.activeId : null,
      multi: p.multi === true,
      multiIds: Array.isArray(p.multiIds) ? p.multiIds.filter((x) => typeof x === 'string') : [],
      autolockMin:
        typeof p.autolockMin === 'number' && p.autolockMin >= 1 && p.autolockMin <= 1440
          ? Math.trunc(p.autolockMin)
          : DEFAULT_AUTOLOCK_MIN,
    };
  } catch {
    return def;
  }
}

export class TradingWallets {
  private state: TradingState;
  private readonly listeners = new Set<() => void>();
  private session = new Map<string, TradingWallet>();
  private readonly gas = new GasCache();
  private readonly autolock: AutoLock;

  constructor(
    readonly vault: TradingVault,
    private readonly deps: TradingDeps,
  ) {
    const p = readPrefs(deps.storage);
    this.state = {
      status: 'loading',
      wallets: [],
      activeId: p.activeId,
      multi: p.multi,
      multiIds: p.multiIds,
      autolockMin: p.autolockMin,
      error: null,
      sessionSeq: 0,
    };
    this.autolock = new AutoLock({
      timeoutMs: p.autolockMin * 60_000,
      onLock: () => this.lock(),
    });
  }

  get = (): TradingState => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  private set(patch: Partial<TradingState>): void {
    this.state = { ...this.state, ...patch };
    if ('activeId' in patch || 'multi' in patch || 'multiIds' in patch || 'autolockMin' in patch) {
      const { activeId, multi, multiIds, autolockMin } = this.state;
      try {
        this.deps.storage?.setItem(
          PREFS_KEY,
          JSON.stringify({ activeId, multi, multiIds, autolockMin } satisfies Prefs),
        );
      } catch {
        // private mode: prefs stay in memory
      }
    }
    for (const l of this.listeners) l();
  }

  async init(): Promise<void> {
    try {
      const wallets = await this.vault.list();
      const activeId =
        wallets.find((w) => w.id === this.state.activeId)?.id ?? wallets[0]?.id ?? null;
      this.set({
        wallets,
        activeId,
        multiIds: this.state.multiIds.filter((id) => wallets.some((w) => w.id === id)),
        status: wallets.length === 0 ? 'empty' : this.session.size ? 'unlocked' : 'locked',
      });
    } catch (e) {
      this.set({ status: 'unavailable', error: (e as Error).message });
    }
  }

  // ---------------------------------------------------------------- session

  private open(keys: UnlockedKey[]): void {
    for (const k of keys) {
      try {
        const signer = LocalSigner.fromPrivateKey(k.privateKey);
        const tx = new TxManager({
          client: this.deps.client,
          signer,
          address: signer.address,
          appId: this.deps.appId,
          watcher: this.deps.watcher,
          gasCache: this.gas,
        });
        this.session.set(k.meta.id, { meta: k.meta, address: signer.address as Address, tx });
      } finally {
        // LocalSigner copied the key; the decrypted buffer is wiped right away
        k.privateKey.fill(0);
      }
    }
  }

  async unlock(password: string): Promise<void> {
    const keys = await this.vault.unlock(password);
    this.session.clear();
    this.open(keys);
    this.autolock.start();
    this.set({ status: 'unlocked', error: null, sessionSeq: this.state.sessionSeq + 1 });
  }

  /** Drops every key from memory. */
  lock(): void {
    this.autolock.stop();
    this.session.clear();
    if (this.state.status === 'unlocked')
      this.set({ status: 'locked', sessionSeq: this.state.sessionSeq + 1 });
  }

  /** User activity (pointer, keys): restarts the auto-lock clock. */
  touch(): void {
    this.autolock.touch();
  }

  /** Re-checks the idle time (tab came back to the foreground). */
  checkIdle(): void {
    this.autolock.check();
  }

  autolockRemainingMs(): number {
    return this.autolock.remainingMs();
  }

  setAutolockMin(min: number): void {
    this.set({ autolockMin: min });
    this.autolock.setTimeoutMs(min * 60_000);
  }

  // ---------------------------------------------------------------- vault ops

  private async afterAdd(added: UnlockedKey, password: string): Promise<WalletMeta> {
    const wasUnlocked = this.state.status === 'unlocked';
    const wallets = await this.vault.list();
    if (wasUnlocked) this.open([added]);
    else {
      added.privateKey.fill(0);
      // the password was just proven: open the whole session with it
      await this.unlock(password);
    }
    this.set({
      wallets,
      activeId: this.state.activeId ?? added.meta.id,
      status: 'unlocked',
      sessionSeq: this.state.sessionSeq + 1,
    });
    if (!this.autolock.running) this.autolock.start();
    return added.meta;
  }

  async create(label: string, password: string): Promise<WalletMeta> {
    const added = await this.vault.create(label, password);
    return this.afterAdd(added, password);
  }

  async importKey(hex: string, label: string, password: string): Promise<WalletMeta> {
    const added = await this.vault.importKey(hex, label, password);
    return this.afterAdd(added, password);
  }

  exportKey(id: string, password: string): Promise<string> {
    return this.vault.exportKey(id, password);
  }

  async rename(id: string, label: string): Promise<void> {
    const meta = await this.vault.rename(id, label);
    const w = this.session.get(id);
    if (w) this.session.set(id, { ...w, meta });
    this.set({ wallets: this.state.wallets.map((x) => (x.id === id ? meta : x)) });
  }

  async remove(id: string, password: string): Promise<void> {
    await this.vault.remove(id, password);
    this.session.delete(id);
    const wallets = this.state.wallets.filter((w) => w.id !== id);
    this.set({
      wallets,
      activeId: this.state.activeId === id ? (wallets[0]?.id ?? null) : this.state.activeId,
      multiIds: this.state.multiIds.filter((x) => x !== id),
      status: wallets.length === 0 ? 'empty' : this.state.status,
      sessionSeq: this.state.sessionSeq + 1,
    });
    if (wallets.length === 0) this.lock();
  }

  /** Forgotten password: drops every wallet from this browser (the UI asks for a typed confirmation). */
  async erase(): Promise<void> {
    this.lock();
    await this.vault.erase();
    this.set({
      wallets: [],
      activeId: null,
      multi: false,
      multiIds: [],
      status: 'empty',
      sessionSeq: this.state.sessionSeq + 1,
    });
  }

  // ---------------------------------------------------------------- selection

  setActive(id: string): void {
    if (this.state.wallets.some((w) => w.id === id)) this.set({ activeId: id });
  }

  setMulti(on: boolean): void {
    const ids = this.state.multiIds.length
      ? this.state.multiIds
      : this.state.activeId
        ? [this.state.activeId]
        : [];
    this.set({ multi: on, multiIds: ids });
  }

  toggleMultiId(id: string): void {
    const has = this.state.multiIds.includes(id);
    if (has && this.state.multiIds.length === 1) return; // keep at least one
    this.set({
      multiIds: has ? this.state.multiIds.filter((x) => x !== id) : [...this.state.multiIds, id],
    });
  }

  // ---------------------------------------------------------------- access

  wallet(id: string | null | undefined): TradingWallet | undefined {
    return id ? this.session.get(id) : undefined;
  }

  active(): TradingWallet | undefined {
    return this.wallet(this.state.activeId);
  }

  /** Wallets a trade runs on: the multi selection, else the active wallet. */
  selected(): TradingWallet[] {
    if (this.state.status !== 'unlocked') return [];
    if (this.state.multi) {
      const list = this.state.multiIds
        .map((id) => this.session.get(id))
        .filter((w): w is TradingWallet => !!w);
      if (list.length) return list;
    }
    const a = this.active();
    return a ? [a] : [];
  }

  all(): TradingWallet[] {
    return [...this.session.values()];
  }

  /** Addresses of every trading wallet (locked or not): for feeds and "my trades". */
  addresses(): Address[] {
    return this.state.wallets.map((w) => w.address);
  }

  dispose(): void {
    this.lock();
    this.listeners.clear();
  }
}

export { VaultError };
