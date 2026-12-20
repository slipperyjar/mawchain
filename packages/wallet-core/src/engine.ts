/**
 * WalletEngine: the one place where decrypted keys live (P08 §1).
 *
 * - The extension runs it in the background service worker; the web wallet in the page. Screens
 *   reach it through `WalletBackend` (directly, or proxied over `chrome.runtime`).
 * - Secrets exist only in this object's memory while unlocked; the store gets the encrypted vault
 *   and public metadata. A `SessionStore` (extension) keeps an opaque blob so a restarted service
 *   worker stays unlocked until the auto-lock deadline.
 * - Auto-lock after `autoLockMinutes` (1–60, default 15) of inactivity.
 * - dApp requests (02 §5) are checked against per-origin permissions, queued for the user with a
 *   5-minute timeout, decoded, risk-assessed and simulated before anything is signed.
 */
import { getNetwork, type Network } from '@degen/sdk/config';
import { DegenClient } from '@degen/sdk/client';
import {
  NameService,
  TxError,
  WalletError,
  buildMemo,
  cleanText,
  fromBase64,
  toBase64,
  type StdFee,
} from '@degen/sdk/core';
import { decryptSecret, type EncryptOptions } from '@degen/sdk/crypto';
import { decodeMsg, type DecodedMsg } from '@degen/sdk/decode';
import { lookupType } from '@degen/sdk/registry';
import { TxManager } from '@degen/sdk/tx';
import type { LocalSigner } from '@degen/sdk/wallet';
import type { EncodeObjectJson } from '@degen/types';
import { PubKey } from 'cosmjs-types/cosmos/crypto/secp256k1/keys';
import { AuthInfo, SignDoc, TxBody } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import type {
  AccountView,
  NetworkView,
  NewSecret,
  PreparedTxView,
  RequestPayload,
  RequestView,
  TxOutcome,
  WalletBackend,
  WalletView,
} from './backend.ts';
import { BLOCKLIST_REFRESH_MS, STORAGE_KEYS, WALLET_APP_ID } from './constants.ts';
import { newId, parseMnemonic, parsePrivateKey, signerFor, type KeyringSecret } from './keyring.ts';
import {
  canonicalOrigin,
  grant,
  hostOf,
  isConnected,
  revoke,
  touchSite,
  type SiteMap,
} from './permissions.ts';
import { EMPTY_BLOCKLIST, checkOrigin, parseBlocklist, type Blocklist } from './phishing.ts';
import {
  ProviderErrorCode,
  ProviderRpcError,
  isProviderMethod,
  randomId,
  type ProviderAccount,
  type ProviderEvent,
} from './provider/protocol.ts';
import { RequestQueue } from './requests.ts';
import { assessArbitrary, assessTx } from './risk.ts';
import { applySettings, loadSettings, type WalletSettings } from './settings.ts';
import type { KeyValueStore, SessionStore } from './storage.ts';
import { TokenCache, objectsOf, prepareTx, type PreparedTx } from './txflow.ts';
import {
  changeVaultPassword,
  createVault,
  isStoredVault,
  nextAccount,
  parseSecrets,
  sealSecrets,
  serializeSecrets,
  unlockVault,
  type StoredVault,
  type StoredVaultV2,
  type VaultSecrets,
} from './vault.ts';

/** Auto-lock timer. The extension implements it with `chrome.alarms` (survives worker restarts). */
export interface Scheduler {
  schedule(at: number, cb: () => void): void;
  cancel(): void;
}

export class TimeoutScheduler implements Scheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  schedule(at: number, cb: () => void): void {
    this.cancel();
    // setTimeout caps at ~24.8 days; auto-lock is at most 60 minutes.
    this.timer = setTimeout(cb, Math.max(0, at - Date.now()));
  }
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export interface EngineOptions {
  store: KeyValueStore;
  session?: SessionStore;
  scheduler?: Scheduler;
  now?: () => number;
  /** Fetches the remote blocklist JSON (`https://{DOMAIN}/wallet-blocklist.json`). */
  fetchBlocklist?: () => Promise<unknown>;
  /** Chain client per network (tests inject a fake). */
  clientFactory?: (network: Network) => DegenClient;
  /** KDF of new envelopes (tests use the minimum PBKDF2 iterations). */
  kdf?: EncryptOptions;
  /** Delivers provider events to the connected origins (extension: their ports). */
  onProviderEvent?: (event: ProviderEvent, payload: unknown, origins: string[]) => void;
  /** A new dApp request is waiting (extension: open the approval window). */
  onRequest?: (request: RequestView) => void;
}

interface PreparedEntry {
  view: PreparedTxView;
  prepared: PreparedTx;
  createdAt: number;
}

const MAX_MSGS = 32;
const MAX_ARBITRARY_CHARS = 4096;
const PREPARED_TTL_MS = 10 * 60_000;
const SESSION_SAVE_THROTTLE_MS = 15_000;
const NAME_LOOKUP_TIMEOUT_MS = 1_500;

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]).catch(
    () => fallback,
  );
}

function invalid(message: string): never {
  throw new ProviderRpcError(ProviderErrorCode.INVALID_PARAMS, message);
}

function parseFee(fee: unknown): 'auto' | StdFee {
  if (fee === undefined || fee === null || fee === 'auto') return 'auto';
  const f = fee as { amount?: unknown; gas?: unknown };
  if (!Array.isArray(f.amount) || typeof f.gas !== 'string' || !/^\d{1,12}$/.test(f.gas)) {
    invalid('fee must be "auto" or { amount: Coin[], gas: string }');
  }
  const amount = f.amount.map((c: { denom?: unknown; amount?: unknown }) => {
    if (
      typeof c?.denom !== 'string' ||
      typeof c?.amount !== 'string' ||
      !/^\d{1,40}$/.test(c.amount)
    ) {
      invalid('fee.amount must be a list of { denom, amount } with integer amounts');
    }
    return { denom: c.denom, amount: c.amount };
  });
  return { amount, gas: f.gas };
}

function parseMsgs(msgs: unknown): EncodeObjectJson[] {
  if (!Array.isArray(msgs) || msgs.length === 0) invalid('msgs must be a non-empty array');
  if (msgs.length > MAX_MSGS) invalid(`at most ${MAX_MSGS} messages per transaction`);
  return msgs.map((m: { typeUrl?: unknown; value?: unknown }) => {
    if (typeof m?.typeUrl !== 'string' || !m.typeUrl.startsWith('/') || m.typeUrl.length > 256) {
      invalid('every message needs a typeUrl');
    }
    if (typeof m.value !== 'object' || m.value === null || Array.isArray(m.value)) {
      invalid('every message needs an object value (proto3 JSON)');
    }
    return { typeUrl: m.typeUrl, value: m.value as Record<string, unknown> };
  });
}

export class WalletEngine implements WalletBackend {
  readonly ready: Promise<void>;

  private readonly store: KeyValueStore;
  private readonly session: SessionStore | undefined;
  private readonly scheduler: Scheduler;
  private readonly now: () => number;
  private readonly opts: EngineOptions;

  private record: StoredVaultV2 | null = null;
  private legacy: StoredVault | null = null;
  private secrets: VaultSecrets | null = null;
  private settings: WalletSettings = loadSettings(undefined);
  private sites: SiteMap = {};
  private blocklist: Blocklist = EMPTY_BLOCKLIST;
  private autoLockAt: number | null = null;
  private lastSessionSave = 0;

  private network!: Network;
  private client!: DegenClient;
  private names!: NameService;
  private tokens!: TokenCache;
  private readonly signers = new Map<string, LocalSigner>();
  private readonly managers = new Map<string, TxManager>();
  private readonly prepared = new Map<string, PreparedEntry>();
  /** Sign docs of pending signDirect requests by request id (never sent to the UI). */
  private readonly docs = new Map<string, SignDoc>();
  private readonly requests: RequestQueue<RequestPayload>;
  private readonly listeners = new Set<(view: WalletView) => void>();
  private notifyQueued = false;

  constructor(opts: EngineOptions) {
    this.opts = opts;
    this.store = opts.store;
    this.session = opts.session;
    this.scheduler = opts.scheduler ?? new TimeoutScheduler();
    this.now = opts.now ?? Date.now;
    this.requests = new RequestQueue<RequestPayload>(() => this.notify());
    this.applyNetwork();
    this.ready = this.init();
  }

  // ------------------------------------------------------------------ lifecycle

  private async init(): Promise<void> {
    const [vault, settings, sites, blocklist] = await Promise.all([
      this.store.get<unknown>(STORAGE_KEYS.vault),
      this.store.get<unknown>(STORAGE_KEYS.settings),
      this.store.get<SiteMap>(STORAGE_KEYS.sites),
      this.store.get<Blocklist>(STORAGE_KEYS.blocklist),
    ]);
    if (isStoredVault(vault)) {
      if (vault.version === 2) this.record = vault;
      else this.legacy = vault;
    }
    this.settings = loadSettings(settings);
    this.sites = sites && typeof sites === 'object' ? sites : {};
    this.blocklist = blocklist && Array.isArray(blocklist.hosts) ? blocklist : EMPTY_BLOCKLIST;
    this.applyNetwork();
    await this.restoreSession();
    if (this.opts.fetchBlocklist && this.now() - this.blocklist.updatedAt > BLOCKLIST_REFRESH_MS) {
      void this.refreshBlocklist().catch(() => undefined);
    }
    this.notify();
  }

  private async restoreSession(): Promise<void> {
    if (!this.session || !this.record) return;
    try {
      const s = await this.session.load();
      if (!s) return;
      if (s.autoLockAt <= this.now()) {
        await this.session.clear();
        return;
      }
      this.secrets = parseSecrets(s.secrets);
      s.secrets.fill(0);
      this.autoLockAt = s.autoLockAt;
      this.scheduler.schedule(s.autoLockAt, () => void this.lock());
    } catch {
      await this.session.clear().catch(() => undefined);
    }
  }

  private applyNetwork(): void {
    const node = this.settings.customNode;
    this.network = getNetwork(
      this.settings.env,
      node ? { rest: node.rest, ...(node.api ? { api: node.api } : {}) } : {},
    );
    this.client =
      this.opts.clientFactory?.(this.network) ?? new DegenClient({ network: this.network });
    this.names = new NameService(this.client.nameResolver());
    this.tokens = new TokenCache(() => this.client);
    this.managers.clear();
  }

  /** Called by the extension when the worker wakes on the auto-lock alarm. */
  async checkAutoLock(): Promise<void> {
    await this.ready;
    if (this.autoLockAt !== null && this.autoLockAt <= this.now()) await this.lock();
  }

  // ------------------------------------------------------------------ state

  private get status(): WalletView['status'] {
    if (!this.record && !this.legacy) return 'empty';
    return this.secrets ? 'unlocked' : 'locked';
  }

  private accountViews(): AccountView[] {
    if (!this.record) return [];
    return this.record.accounts.map((a) => ({
      id: a.id,
      keyringId: a.keyringId,
      keyringKind: a.keyringKind ?? 'mnemonic',
      index: a.index,
      name: a.name,
      address: a.address,
      pubKey: a.pubKey,
      hidden: a.hidden,
    }));
  }

  private networkView(): NetworkView {
    return {
      env: this.network.env,
      chainId: this.network.chainId,
      rest: this.network.rest,
      rpc: this.network.rpc,
      api: this.network.api,
      apiWs: this.network.apiWs,
      custom: this.settings.customNode !== null,
    };
  }

  private requestViews(): RequestView[] {
    return this.requests.list().map((r) => ({
      id: r.id,
      origin: r.origin,
      originCheck: checkOrigin(r.origin, this.blocklist),
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      payload: r.payload,
    }));
  }

  private view(): WalletView {
    return {
      status: this.status,
      accounts: this.accountViews(),
      selectedId: this.record?.selectedId ?? null,
      settings: { ...this.settings },
      network: this.networkView(),
      autoLockAt: this.autoLockAt,
      requests: this.requestViews(),
      sites: Object.values(this.sites).sort((a, b) => b.lastUsedAt - a.lastUsedAt),
      blocklistUpdatedAt: this.blocklist.updatedAt,
    };
  }

  async getState(): Promise<WalletView> {
    await this.ready;
    return this.view();
  }

  subscribe(cb: (view: WalletView) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify(): void {
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    queueMicrotask(() => {
      this.notifyQueued = false;
      const v = this.view();
      for (const cb of this.listeners) cb(v);
    });
  }

  private selected() {
    const r = this.record;
    const a = r?.accounts.find((x) => x.id === r.selectedId) ?? r?.accounts[0];
    if (!a) throw new WalletError('NO_ACCOUNT', 'The wallet has no account yet');
    return a;
  }

  private requireUnlocked(): VaultSecrets {
    if (!this.secrets) throw new WalletError('LOCKED', 'Unlock the wallet first');
    return this.secrets;
  }

  private async saveRecord(): Promise<void> {
    if (this.record) await this.store.set(STORAGE_KEYS.vault, this.record);
  }

  private async saveSession(force = false): Promise<void> {
    if (!this.session || !this.secrets || this.autoLockAt === null) return;
    const now = this.now();
    if (!force && now - this.lastSessionSave < SESSION_SAVE_THROTTLE_MS) return;
    this.lastSessionSave = now;
    const bytes = serializeSecrets(this.secrets);
    try {
      await this.session.save(bytes, { autoLockAt: this.autoLockAt });
    } finally {
      bytes.fill(0);
    }
  }

  private startSession(): void {
    this.autoLockAt = this.now() + this.settings.autoLockMinutes * 60_000;
    this.scheduler.schedule(this.autoLockAt, () => void this.lock());
  }

  // ------------------------------------------------------------------ vault

  async createWallet(input: {
    secret: NewSecret;
    password: string;
    accountName?: string;
  }): Promise<void> {
    await this.ready;
    if (this.record || this.legacy) {
      throw new WalletError('EXISTS', 'A wallet already exists here. Reset it in Settings first');
    }
    const secret =
      input.secret.kind === 'mnemonic'
        ? { kind: 'mnemonic' as const, mnemonic: parseMnemonic(input.secret.mnemonic) }
        : { kind: 'privateKey' as const, privateKeyHex: parsePrivateKey(input.secret.privateKey) };
    const { record, secrets } = await createVault({
      password: input.password,
      secret,
      accountName: input.accountName ? cleanText(input.accountName, 24) : undefined,
      now: this.now(),
      kdf: this.opts.kdf,
    });
    this.record = record;
    this.secrets = secrets;
    await this.saveRecord();
    this.startSession();
    await this.saveSession(true);
    this.notify();
  }

  async unlock(password: string): Promise<void> {
    await this.ready;
    const stored = this.record ?? this.legacy;
    if (!stored) throw new WalletError('EMPTY', 'Create or import a wallet first');
    const unlocked = await unlockVault(stored, password);
    this.record = unlocked.record;
    this.legacy = null;
    this.secrets = unlocked.secrets;
    if (unlocked.changed) await this.saveRecord();
    this.startSession();
    await this.saveSession(true);
    this.notify();
  }

  async lock(): Promise<void> {
    await this.ready;
    this.secrets = null;
    this.signers.clear();
    this.managers.clear();
    this.prepared.clear();
    this.autoLockAt = null;
    this.scheduler.cancel();
    await this.session?.clear().catch(() => undefined);
    this.notify();
  }

  async touch(): Promise<void> {
    await this.ready;
    if (!this.secrets) return;
    this.startSession();
    await this.saveSession();
    this.notify();
  }

  async resetWallet(): Promise<void> {
    await this.ready;
    const origins = Object.keys(this.sites);
    await this.lock();
    this.record = null;
    this.legacy = null;
    this.sites = {};
    await Promise.all([
      this.store.remove(STORAGE_KEYS.vault),
      this.store.remove(STORAGE_KEYS.sites),
    ]);
    this.requests.rejectAll(
      new ProviderRpcError(ProviderErrorCode.DISCONNECTED, 'The wallet was reset'),
    );
    if (origins.length) this.opts.onProviderEvent?.('disconnect', null, origins);
    this.notify();
  }

  async changePassword(oldPassword: string, newPassword: string): Promise<void> {
    await this.ready;
    if (!this.record) throw new WalletError('EMPTY', 'Create or import a wallet first');
    this.record = await changeVaultPassword(this.record, oldPassword, newPassword, this.opts.kdf);
    await this.saveRecord();
    this.notify();
  }

  /** Decrypts the stored envelope: checks the password without touching the session. */
  private async verifyPassword(password: string): Promise<VaultSecrets> {
    if (!this.record) throw new WalletError('EMPTY', 'Create or import a wallet first');
    const bytes = await decryptSecret(this.record.envelope, password);
    try {
      return parseSecrets(bytes);
    } finally {
      bytes.fill(0);
    }
  }

  async revealSecret(keyringId: string, password: string): Promise<string> {
    await this.ready;
    const secrets = await this.verifyPassword(password);
    const k = secrets.keyrings.find((x) => x.id === keyringId);
    if (!k) throw new WalletError('NOT_FOUND', 'No such key in this wallet');
    return k.kind === 'mnemonic' ? k.mnemonic : k.privateKeyHex;
  }

  // ------------------------------------------------------------------ accounts

  async addAccount(input: { keyringId?: string; name?: string }): Promise<string> {
    await this.ready;
    const secrets = this.requireUnlocked();
    const record = this.record as StoredVaultV2;
    const keyring = input.keyringId
      ? secrets.keyrings.find((k) => k.id === input.keyringId)
      : secrets.keyrings.find((k) => k.kind === 'mnemonic');
    if (!keyring)
      throw new WalletError('NOT_FOUND', 'Import a recovery phrase to derive more accounts');
    if (keyring.kind !== 'mnemonic') {
      throw new WalletError('NOT_HD', 'A private key holds exactly one account');
    }
    const account = nextAccount(
      record,
      keyring,
      input.name ? cleanText(input.name, 24) : undefined,
    );
    record.accounts.push(account);
    await this.selectInternal(account.id);
    return account.id;
  }

  async importAccount(input: {
    secret: NewSecret;
    password: string;
    name?: string;
  }): Promise<string> {
    await this.ready;
    this.requireUnlocked();
    const current = await this.verifyPassword(input.password);
    const record = this.record as StoredVaultV2;
    const now = this.now();
    let keyring: KeyringSecret;
    if (input.secret.kind === 'mnemonic') {
      const mnemonic = parseMnemonic(input.secret.mnemonic);
      if (current.keyrings.some((k) => k.kind === 'mnemonic' && k.mnemonic === mnemonic)) {
        throw new WalletError('DUPLICATE', 'This recovery phrase is already in the wallet');
      }
      keyring = { id: newId(), kind: 'mnemonic', mnemonic, createdAt: now };
    } else {
      const privateKeyHex = parsePrivateKey(input.secret.privateKey);
      if (
        current.keyrings.some((k) => k.kind === 'privateKey' && k.privateKeyHex === privateKeyHex)
      ) {
        throw new WalletError('DUPLICATE', 'This private key is already in the wallet');
      }
      keyring = { id: newId(), kind: 'privateKey', privateKeyHex, createdAt: now };
    }
    const account = nextAccount(
      record,
      keyring,
      input.name ? cleanText(input.name, 24) : undefined,
    );
    if (record.accounts.some((a) => a.address === account.address)) {
      throw new WalletError('DUPLICATE', 'This account is already in the wallet');
    }
    const secrets: VaultSecrets = { v: 2, keyrings: [...current.keyrings, keyring] };
    record.envelope = await sealSecrets(secrets, input.password, this.opts.kdf);
    record.accounts.push(account);
    this.secrets = secrets;
    await this.saveSession(true);
    await this.selectInternal(account.id);
    return account.id;
  }

  async renameAccount(id: string, name: string): Promise<void> {
    await this.ready;
    const clean = cleanText(name, 24);
    if (!clean) throw new WalletError('BAD_NAME', 'Enter a name');
    const a = this.record?.accounts.find((x) => x.id === id);
    if (!a) throw new WalletError('NOT_FOUND', 'No such account');
    a.name = clean;
    await this.saveRecord();
    this.notify();
  }

  async setAccountHidden(id: string, hidden: boolean): Promise<void> {
    await this.ready;
    const record = this.record;
    const a = record?.accounts.find((x) => x.id === id);
    if (!record || !a) throw new WalletError('NOT_FOUND', 'No such account');
    if (hidden && record.accounts.filter((x) => !x.hidden && x.id !== id).length === 0) {
      throw new WalletError('LAST_ACCOUNT', 'Keep at least one account visible');
    }
    a.hidden = hidden;
    if (hidden && record.selectedId === id) {
      const next = record.accounts.find((x) => !x.hidden);
      if (next) return this.selectInternal(next.id);
    }
    await this.saveRecord();
    this.notify();
  }

  async selectAccount(id: string): Promise<void> {
    await this.ready;
    if (!this.record?.accounts.some((a) => a.id === id)) {
      throw new WalletError('NOT_FOUND', 'No such account');
    }
    await this.selectInternal(id);
  }

  private async selectInternal(id: string): Promise<void> {
    const record = this.record as StoredVaultV2;
    const changed = record.selectedId !== id;
    record.selectedId = id;
    const a = record.accounts.find((x) => x.id === id);
    if (a?.hidden) a.hidden = false;
    await this.saveRecord();
    this.notify();
    const origins = Object.keys(this.sites);
    if (changed && origins.length) {
      const info = await this.accountInfo();
      this.opts.onProviderEvent?.('accountChanged', info, origins);
    }
  }

  private async accountInfo(): Promise<ProviderAccount> {
    const a = this.selected();
    const name = await withTimeout(this.names.reverse(a.address), NAME_LOOKUP_TIMEOUT_MS, null);
    return { address: a.address, pubKey: a.pubKey, name: name ? `${name}` : null };
  }

  private signer(): LocalSigner {
    const secrets = this.requireUnlocked();
    const a = this.selected();
    const cached = this.signers.get(a.id);
    if (cached) return cached;
    const k = secrets.keyrings.find((x) => x.id === a.keyringId);
    if (!k) throw new WalletError('NOT_FOUND', 'The key of this account is missing');
    const s = signerFor(k, a.index);
    if (s.address !== a.address)
      throw new WalletError('MISMATCH', 'Account metadata does not match its key');
    this.signers.set(a.id, s);
    return s;
  }

  private manager(): TxManager {
    const s = this.signer();
    let m = this.managers.get(s.address);
    if (!m) {
      m = new TxManager({ client: this.client, signer: s, address: s.address });
      this.managers.set(s.address, m);
    }
    return m;
  }

  // ------------------------------------------------------------------ settings, sites

  async updateSettings(patch: Partial<WalletSettings>): Promise<void> {
    await this.ready;
    const prev = this.settings;
    const next = applySettings(prev, patch);
    this.settings = next;
    await this.store.set(STORAGE_KEYS.settings, next);
    const netChanged =
      prev.env !== next.env || JSON.stringify(prev.customNode) !== JSON.stringify(next.customNode);
    if (netChanged) {
      const before = this.network.chainId;
      this.applyNetwork();
      this.prepared.clear();
      const origins = Object.keys(this.sites);
      if (origins.length && before !== this.network.chainId) {
        this.opts.onProviderEvent?.('chainChanged', { chainId: this.network.chainId }, origins);
      }
    }
    if (prev.autoLockMinutes !== next.autoLockMinutes && this.secrets) {
      this.startSession();
      await this.saveSession(true);
    }
    this.notify();
  }

  async revokeSite(origin: string): Promise<void> {
    await this.ready;
    if (!this.sites[origin]) return;
    this.sites = revoke(this.sites, origin);
    await this.store.set(STORAGE_KEYS.sites, this.sites);
    this.requests.rejectAll(
      new ProviderRpcError(ProviderErrorCode.UNAUTHORIZED, 'The site was disconnected'),
      origin,
    );
    this.opts.onProviderEvent?.('disconnect', null, [origin]);
    this.notify();
  }

  async refreshBlocklist(): Promise<void> {
    await this.ready;
    if (!this.opts.fetchBlocklist) return;
    const raw = await this.opts.fetchBlocklist();
    this.blocklist = parseBlocklist(raw, this.now());
    await this.store.set(STORAGE_KEYS.blocklist, this.blocklist);
    this.notify();
  }

  /** Connected origins (for routing provider events). */
  connectedOrigins(): string[] {
    return Object.keys(this.sites);
  }

  isConnected(origin: string): boolean {
    return isConnected(this.sites, origin);
  }

  // ------------------------------------------------------------------ wallet transactions

  private toView(id: string, p: PreparedTx): PreparedTxView {
    return { id, ...p };
  }

  private gcPrepared(): void {
    const cutoff = this.now() - PREPARED_TTL_MS;
    for (const [id, e] of this.prepared) if (e.createdAt < cutoff) this.prepared.delete(id);
  }

  async prepareTx(input: { msgs: EncodeObjectJson[]; memo?: string }): Promise<PreparedTxView> {
    await this.ready;
    this.requireUnlocked();
    this.gcPrepared();
    const a = this.selected();
    const memo = buildMemo({ app: WALLET_APP_ID, user: input.memo });
    const prepared = await prepareTx({
      client: this.client,
      address: a.address,
      pubKey: a.pubKey,
      msgs: parseMsgs(input.msgs),
      memo,
      fee: 'auto',
      tokens: this.tokens,
    });
    const id = randomId(8);
    const view = this.toView(id, prepared);
    this.prepared.set(id, { view, prepared, createdAt: this.now() });
    return view;
  }

  async executeTx(id: string): Promise<TxOutcome> {
    await this.ready;
    const entry = this.prepared.get(id);
    if (!entry)
      throw new WalletError('EXPIRED', 'This review expired. Prepare the transaction again');
    if (entry.prepared.address !== this.selected().address) {
      throw new WalletError(
        'ACCOUNT_CHANGED',
        'The account changed. Prepare the transaction again',
      );
    }
    this.prepared.delete(id);
    const res = await this.manager().send(objectsOf(entry.prepared), {
      fee: entry.prepared.fee,
      memo: entry.prepared.memo,
    });
    await this.touch();
    return { txHash: res.txHash, code: res.code, height: res.height, rawLog: res.rawLog };
  }

  async discardTx(id: string): Promise<void> {
    this.prepared.delete(id);
  }

  // ------------------------------------------------------------------ dApp requests

  /**
   * Entry point of every provider call (extension background, web popup). `origin` must come from
   * the transport (port sender, `event.origin`), never from the request body.
   */
  async handleProviderRequest(
    rawOrigin: string,
    method: string,
    params: unknown,
  ): Promise<unknown> {
    await this.ready;
    let origin: string;
    try {
      origin = canonicalOrigin(rawOrigin);
    } catch {
      throw new ProviderRpcError(ProviderErrorCode.UNAUTHORIZED, 'Unsupported origin');
    }
    if (!isProviderMethod(method)) {
      throw new ProviderRpcError(
        ProviderErrorCode.UNSUPPORTED_METHOD,
        `Unknown method ${String(method).slice(0, 64)}`,
      );
    }
    const p = (params ?? {}) as Record<string, unknown>;
    switch (method) {
      case 'connect':
        return this.providerConnect(origin, p.chainId);
      case 'getAccount':
        return this.isConnected(origin) && this.record ? this.accountInfo() : null;
      case 'disconnect':
        await this.revokeSite(origin);
        return null;
      default:
        break;
    }
    if (!this.isConnected(origin)) {
      throw new ProviderRpcError(ProviderErrorCode.UNAUTHORIZED, 'Connect the site first');
    }
    this.sites = touchSite(this.sites, origin, this.now());
    void this.store.set(STORAGE_KEYS.sites, this.sites);
    switch (method) {
      case 'signAndBroadcast':
        return this.providerSignAndBroadcast(origin, p);
      case 'signDirect':
        return this.providerSignDirect(origin, p);
      case 'signArbitrary':
        return this.providerSignArbitrary(origin, p);
      default:
        throw new ProviderRpcError(ProviderErrorCode.UNSUPPORTED_METHOD, 'Unknown method');
    }
  }

  private enqueue(
    origin: string,
    payload: RequestPayload,
  ): { id: string; promise: Promise<unknown> } {
    const req = this.requests.add(origin, payload);
    const view = this.requestViews().find((r) => r.id === req.id);
    if (view) this.opts.onRequest?.(view);
    return req;
  }

  private async providerConnect(origin: string, chainId: unknown): Promise<unknown> {
    if (chainId !== undefined && chainId !== null && chainId !== this.network.chainId) {
      throw new ProviderRpcError(
        ProviderErrorCode.CHAIN_MISMATCH,
        `The wallet is on ${this.network.chainId}, not ${String(chainId).slice(0, 64)}`,
      );
    }
    if (this.record && this.isConnected(origin)) return this.accountInfo();
    const { promise } = this.enqueue(origin, {
      kind: 'connect',
      chainId: typeof chainId === 'string' ? chainId : null,
    });
    return promise;
  }

  private async providerSignAndBroadcast(
    origin: string,
    p: Record<string, unknown>,
  ): Promise<unknown> {
    const msgs = parseMsgs(p.msgs);
    const memo = p.memo === undefined || p.memo === null ? '' : String(p.memo);
    if ([...memo].length > 256) invalid('memo is longer than 256 characters');
    const fee = parseFee(p.fee);
    const { id, promise } = this.enqueue(origin, { kind: 'tx', prepared: null, error: null });
    void this.prepareRequest(id, msgs, memo, fee);
    return promise;
  }

  private async prepareRequest(
    id: string,
    msgs: EncodeObjectJson[],
    memo: string,
    fee: 'auto' | StdFee,
  ): Promise<void> {
    try {
      const a = this.selected();
      const prepared = await prepareTx({
        client: this.client,
        address: a.address,
        pubKey: a.pubKey,
        msgs,
        memo,
        fee,
        tokens: this.tokens,
      });
      this.requests.update(id, { kind: 'tx', prepared: this.toView(id, prepared), error: null });
    } catch (e) {
      this.requests.update(id, {
        kind: 'tx',
        prepared: null,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  /** Re-runs the simulation of a pending tx request (after a network hiccup). */
  async refreshRequest(id: string): Promise<void> {
    await this.ready;
    const r = this.requests.get(id);
    if (!r || r.payload.kind !== 'tx') return;
    const prev = r.payload.prepared;
    if (!prev) return;
    await this.prepareRequest(id, prev.msgs, prev.memo, prev.fee);
  }

  private async providerSignDirect(origin: string, p: Record<string, unknown>): Promise<unknown> {
    if (typeof p.signDocBase64 !== 'string') invalid('signDocBase64 is required');
    let doc: SignDoc;
    let body: TxBody;
    try {
      doc = SignDoc.decode(fromBase64(p.signDocBase64));
      body = TxBody.decode(doc.bodyBytes);
    } catch {
      invalid('signDocBase64 is not a valid SignDoc');
    }
    if (doc.chainId !== this.network.chainId) {
      throw new ProviderRpcError(
        ProviderErrorCode.CHAIN_MISMATCH,
        `The sign doc is for ${doc.chainId.slice(0, 64)}, the wallet is on ${this.network.chainId}`,
      );
    }
    const a = this.selected();
    let error: string | null = null;
    let fee: StdFee | null = null;
    try {
      const auth = AuthInfo.decode(doc.authInfoBytes);
      const pk = auth.signerInfos[0]?.publicKey;
      if (pk && pk.typeUrl === '/cosmos.crypto.secp256k1.PubKey') {
        if (toBase64(PubKey.decode(pk.value).key) !== a.pubKey) {
          error = 'The sign doc names another signer than the connected account';
        }
      }
      if (auth.fee) fee = { amount: auth.fee.amount, gas: auth.fee.gasLimit.toString() };
    } catch {
      error = 'The auth info of the sign doc cannot be decoded';
    }
    await this.tokens.load(
      body.messages.flatMap((m) => {
        const t = lookupType(m.typeUrl);
        if (!t) return [];
        try {
          const json = t.toJSON(t.decode(m.value)) as Record<string, unknown>;
          return Object.values(json).filter(
            (v): v is string => typeof v === 'string' && v.startsWith('t/'),
          );
        } catch {
          return [];
        }
      }),
    );
    const decoded: DecodedMsg[] = body.messages.map((m) =>
      decodeMsg({ typeUrl: m.typeUrl, value: m.value }, { token: (d) => this.tokens.get(d) }),
    );
    const json: EncodeObjectJson[] = body.messages.map((m) => {
      const t = lookupType(m.typeUrl);
      try {
        return {
          typeUrl: m.typeUrl,
          value: t ? (t.toJSON(t.decode(m.value)) as Record<string, unknown>) : {},
        };
      } catch {
        return { typeUrl: m.typeUrl, value: {} };
      }
    });
    const assessment = assessTx(json, decoded, a.address);
    if (error) {
      assessment.findings.unshift({ msg: -1, risk: 'danger', reason: error });
      assessment.risk = 'danger';
      assessment.requiresAck = true;
    }
    const { id, promise } = this.enqueue(origin, {
      kind: 'signDirect',
      chainId: doc.chainId,
      decoded,
      assessment,
      memo: cleanText(body.memo, 256),
      fee,
      error,
    });
    this.docs.set(id, doc);
    return promise.finally(() => this.docs.delete(id));
  }

  private async providerSignArbitrary(
    origin: string,
    p: Record<string, unknown>,
  ): Promise<unknown> {
    if (typeof p.data !== 'string' || p.data.length === 0)
      invalid('data must be a non-empty string');
    if (p.data.length > MAX_ARBITRARY_CHARS)
      invalid(`data is longer than ${MAX_ARBITRARY_CHARS} characters`);
    const a = this.selected();
    const assessment = assessArbitrary(p.data, hostOf(origin), a.address);
    const { promise } = this.enqueue(origin, { kind: 'arbitrary', data: p.data, assessment });
    return promise;
  }

  async approveRequest(id: string, opts: { acknowledged?: boolean } = {}): Promise<void> {
    await this.ready;
    const r = this.requests.get(id);
    if (!r) throw new WalletError('NOT_FOUND', 'This request is gone (answered or expired)');
    const payload = r.payload;
    if (payload.kind === 'connect') {
      if (!this.record) throw new WalletError('EMPTY', 'Create or import a wallet first');
      const level = checkOrigin(r.origin, this.blocklist).level;
      if ((level === 'blocked' || level === 'suspicious') && !opts.acknowledged) {
        throw new WalletError('NEEDS_ACK', 'Tick the box to confirm you trust this site');
      }
      this.sites = grant(this.sites, r.origin, this.now());
      await this.store.set(STORAGE_KEYS.sites, this.sites);
      const info = await this.accountInfo();
      this.requests.resolve(id, info);
      return;
    }
    this.requireUnlocked();
    const originLevel = checkOrigin(r.origin, this.blocklist).level;
    const needsAck =
      originLevel === 'blocked' ||
      originLevel === 'suspicious' ||
      (payload.kind === 'arbitrary'
        ? payload.assessment.requiresAck
        : payload.kind === 'tx'
          ? (payload.prepared?.assessment.requiresAck ?? true)
          : payload.assessment.requiresAck);
    if (needsAck && !opts.acknowledged) {
      throw new WalletError('NEEDS_ACK', 'Tick the box to confirm you understand the risk');
    }
    if (payload.kind === 'arbitrary') {
      const res = await this.signer().signArbitrary(payload.data);
      this.requests.resolve(id, res);
      await this.touch();
      return;
    }
    if (payload.kind === 'signDirect') {
      const doc = this.docs.get(id);
      if (!doc) throw new WalletError('NOT_FOUND', 'The sign doc is gone');
      const s = this.signer();
      const res = await s.signDirect(s.address, doc);
      this.requests.resolve(id, {
        signatureBase64: res.signature.signature,
        signedBase64: toBase64(SignDoc.encode(res.signed).finish()),
      });
      await this.touch();
      return;
    }
    const prepared = payload.prepared;
    if (!prepared)
      throw new WalletError('NOT_READY', payload.error ?? 'Still simulating, wait a moment');
    if (prepared.simulateError) {
      throw new WalletError(
        'WOULD_FAIL',
        `${prepared.simulateError.title}. ${prepared.simulateError.hint}`,
      );
    }
    if (prepared.address !== this.selected().address) {
      throw new WalletError(
        'ACCOUNT_CHANGED',
        'The account changed since the review. Reject and retry',
      );
    }
    try {
      const res = await this.manager().send(objectsOf(prepared), {
        fee: prepared.fee,
        memo: prepared.memo,
        waitForInclusion: false,
      });
      this.requests.resolve(id, { txHash: res.txHash, code: 0, height: null, rawLog: null });
    } catch (e) {
      if (e instanceof TxError) {
        this.requests.resolve(id, {
          txHash: e.txHash ?? '',
          code: e.txCode,
          height: null,
          rawLog: e.rawLog,
        });
      } else {
        throw e;
      }
    }
    await this.touch();
  }

  async rejectRequest(id: string): Promise<void> {
    await this.ready;
    this.requests.reject(
      id,
      new ProviderRpcError(ProviderErrorCode.USER_REJECTED, 'The user rejected the request'),
    );
  }

  /** Rejects every pending request (approval window closed). */
  async rejectAllRequests(): Promise<void> {
    await this.ready;
    this.requests.rejectAll(
      new ProviderRpcError(ProviderErrorCode.USER_REJECTED, 'The user rejected the request'),
    );
  }
}
