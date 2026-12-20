/**
 * Wallet adapter: `connectWallet(kind)` → one `Signer` for every wallet (02 §5).
 *
 * - `degen`: the Degen Wallet provider (`window.degen` or the `degen:announceProvider` event);
 *   it decodes, signs and broadcasts itself;
 * - `degen-web`: the same provider served by the web wallet in a popup (`./degen-web.ts`) for
 *   browsers without the extension; call it from a click handler;
 * - `keplr` / `leap`: `experimentalSuggestChain(chainInfo)` from 01 §16, then a CosmJS offline
 *   signer (direct, or amino on Ledger) driven by TxManager;
 * - `local`: a private key or mnemonic held in memory (trading wallets, the bot, tests).
 */
import type { OfflineSigner } from '@cosmjs/proto-signing';
import type { AppId, DegenProvider, EncodeObjectJson } from '@degen/types';
import { fromBase64, toBase64 } from '../bytes.ts';
import type { DegenClient } from '../client.ts';
import { TxError, WalletError, TimeoutError, parseChainError } from '../errors.ts';
import { toEncodeObjectJson } from '../registry/index.ts';
import { TxManager, waitForTx, type SendOptions, type TxResult, type TxWatcher } from '../tx.ts';
import { buildMemo } from '../memo.ts';
import type { EncodeObject } from '../types.ts';
import { createWebWalletProvider, type WebWalletOptions } from './degen-web.ts';
import { LocalSigner } from './local.ts';

export { LocalSigner } from './local.ts';
export * from './degen-web.ts';

export type WalletKind = 'degen' | 'degen-web' | 'keplr' | 'leap' | 'local';

export interface WalletAccount {
  address: string;
  /** base64 compressed secp256k1 public key */
  pubKey: string;
  name: string | null;
}

export type WalletEvent = 'accountChanged' | 'disconnect';

/** The one interface apps use, whatever the wallet. */
export interface Signer {
  readonly kind: WalletKind;
  getAccount(): Promise<WalletAccount>;
  signAndBroadcast(msgs: readonly EncodeObject[], opts?: SendOptions): Promise<TxResult>;
  /** ADR-036 signature of `data` (sign-in, 02 §6). */
  signArbitrary(data: string): Promise<{ signatureBase64: string; pubKey: string }>;
  disconnect(): Promise<void>;
  on(event: WalletEvent, cb: (payload: unknown) => void): () => void;
}

export interface ConnectOptions {
  client: DegenClient;
  /** App tag of the memo (02 §1.6). */
  appId?: AppId;
  /** Indexer socket for fast confirmations. */
  watcher?: TxWatcher;
  /** local: private key (hex/bytes) or mnemonic. */
  privateKey?: string | Uint8Array;
  mnemonic?: string;
  accountIndex?: number;
  /** keplr/leap: force a sign mode (default auto: amino on Ledger, direct otherwise). */
  signMode?: 'auto' | 'direct' | 'amino';
  /** degen: inject a provider instead of discovering one (tests, the web wallet bridge). */
  provider?: DegenProvider;
  /** degen: how long to wait for `degen:announceProvider`. Default 600 ms. */
  discoveryTimeoutMs?: number;
  /** degen-web: popup options (wallet URL, timeouts). */
  webWallet?: WebWalletOptions;
}

export async function connectWallet(kind: WalletKind, opts: ConnectOptions): Promise<Signer> {
  switch (kind) {
    case 'degen':
      return connectDegen(opts);
    case 'degen-web':
      // No await before connect(): the popup must open inside the user's click.
      return connectDegen(
        { ...opts, provider: opts.provider ?? createWebWalletProvider(opts.webWallet) },
        'degen-web',
      );
    case 'keplr':
    case 'leap':
      return connectKeplrLike(kind, opts);
    case 'local':
      return connectLocal(opts);
    default:
      throw new WalletError('UNKNOWN_WALLET', `unknown wallet ${String(kind)}`);
  }
}

/** Wallets present in this browser (for the connect modal). */
export async function detectWallets(discoveryTimeoutMs = 300): Promise<WalletKind[]> {
  const out: WalletKind[] = [];
  if (await discoverDegenProvider(discoveryTimeoutMs).catch(() => null)) out.push('degen');
  const w = globalThis as { keplr?: unknown; leap?: unknown };
  if (w.keplr) out.push('keplr');
  if (w.leap) out.push('leap');
  return out;
}

// ---------------------------------------------------------------- local

function signerOverTxManager(
  kind: WalletKind,
  offline: OfflineSigner,
  account: WalletAccount,
  opts: ConnectOptions,
  extra: {
    signArbitrary: (data: string) => Promise<{ signatureBase64: string; pubKey: string }>;
    on?: Signer['on'];
    disconnect?: () => Promise<void>;
  },
): Signer {
  const tx = new TxManager({
    client: opts.client,
    signer: offline,
    address: account.address,
    appId: opts.appId,
    watcher: opts.watcher,
  });
  return {
    kind,
    getAccount: async () => account,
    signAndBroadcast: (msgs, o) => tx.send(msgs, o),
    signArbitrary: extra.signArbitrary,
    disconnect: extra.disconnect ?? (async () => undefined),
    on: extra.on ?? (() => () => undefined),
  };
}

function connectLocal(opts: ConnectOptions): Signer {
  let key: LocalSigner;
  if (opts.privateKey) key = LocalSigner.fromPrivateKey(opts.privateKey);
  else if (opts.mnemonic)
    key = LocalSigner.fromMnemonic(opts.mnemonic, { index: opts.accountIndex });
  else throw new WalletError('NO_KEY', 'local wallet needs privateKey or mnemonic');
  const account = { address: key.address, pubKey: toBase64(key.pubkey), name: null };
  return signerOverTxManager('local', key, account, opts, {
    signArbitrary: (d) => key.signArbitrary(d),
  });
}

// ---------------------------------------------------------------- keplr / leap

interface KeplrKey {
  name: string;
  bech32Address: string;
  pubKey: Uint8Array;
  isNanoLedger: boolean;
}
interface KeplrLike {
  experimentalSuggestChain(info: unknown): Promise<void>;
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<KeplrKey>;
  getOfflineSigner(chainId: string): OfflineSigner;
  getOfflineSignerOnlyAmino(chainId: string): OfflineSigner;
  getOfflineSignerAuto(chainId: string): Promise<OfflineSigner>;
  signArbitrary(
    chainId: string,
    signer: string,
    data: string | Uint8Array,
  ): Promise<{ pub_key: { type: string; value: string }; signature: string }>;
  disable?(chainId?: string): Promise<void>;
}

async function connectKeplrLike(kind: 'keplr' | 'leap', opts: ConnectOptions): Promise<Signer> {
  const ext = (globalThis as Record<string, unknown>)[kind] as KeplrLike | undefined;
  const label = kind === 'keplr' ? 'Keplr' : 'Leap';
  if (!ext) throw new WalletError('NOT_INSTALLED', `${label} is not installed`);
  const network = opts.client.network;
  const chainId = network.chainId;
  try {
    await ext.experimentalSuggestChain(network.chainInfo);
    await ext.enable(chainId);
  } catch (e) {
    throw new WalletError(
      'REJECTED',
      `${label} did not connect: ${(e as Error).message ?? 'rejected'}`,
      { cause: e },
    );
  }
  const key = await ext.getKey(chainId);
  const mode = opts.signMode ?? 'auto';
  const offline =
    mode === 'amino'
      ? ext.getOfflineSignerOnlyAmino(chainId)
      : mode === 'direct'
        ? ext.getOfflineSigner(chainId)
        : await ext.getOfflineSignerAuto(chainId);
  const account: WalletAccount = {
    address: key.bech32Address,
    pubKey: toBase64(key.pubKey),
    name: key.name || null,
  };
  const event = `${kind}_keystorechange`;
  return signerOverTxManager(kind, offline, account, opts, {
    signArbitrary: async (data) => {
      const r = await ext.signArbitrary(chainId, account.address, data);
      return { signatureBase64: r.signature, pubKey: r.pub_key.value };
    },
    on: (ev, cb) => {
      if (ev !== 'accountChanged' || typeof window === 'undefined') return () => undefined;
      const handler = () => cb(null);
      window.addEventListener(event, handler);
      return () => window.removeEventListener(event, handler);
    },
    disconnect: async () => {
      await ext.disable?.(chainId).catch(() => undefined);
    },
  });
}

// ---------------------------------------------------------------- degen provider

interface AnnounceDetail {
  info: { name: string; icon: string; rdns: string };
  provider: DegenProvider;
}

/** Finds the Degen Wallet provider: `window.degen` or the EIP-6963-style announce event. */
export function discoverDegenProvider(timeoutMs = 600): Promise<DegenProvider> {
  const w = globalThis as { degen?: DegenProvider; addEventListener?: Window['addEventListener'] };
  if (w.degen?.isDegen) return Promise.resolve(w.degen);
  if (typeof window === 'undefined')
    return Promise.reject(new WalletError('NOT_INSTALLED', 'Degen Wallet is not available here'));
  return new Promise((resolve, reject) => {
    const onAnnounce = (ev: Event) => {
      const detail = (ev as CustomEvent<AnnounceDetail>).detail;
      if (!detail?.provider?.isDegen) return;
      cleanup();
      resolve(detail.provider);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new TimeoutError('NOT_INSTALLED', 'Degen Wallet is not installed'));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('degen:announceProvider', onAnnounce);
    };
    window.addEventListener('degen:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('degen:requestProvider'));
  });
}

async function connectDegen(
  opts: ConnectOptions,
  kind: 'degen' | 'degen-web' = 'degen',
): Promise<Signer> {
  const provider = opts.provider ?? (await discoverDegenProvider(opts.discoveryTimeoutMs));
  const network = opts.client.network;
  let account: WalletAccount;
  try {
    account = await provider.connect({ chainId: network.chainId });
  } catch (e) {
    throw new WalletError(
      'REJECTED',
      `Degen Wallet did not connect: ${(e as Error).message ?? 'rejected'}`,
      { cause: e },
    );
  }
  return {
    kind,
    getAccount: async () => (await provider.getAccount()) ?? account,
    signArbitrary: (data) => provider.signArbitrary({ data }),
    disconnect: () => provider.disconnect(),
    on: (event, cb) => provider.on(event, cb),
    signAndBroadcast: async (msgs, o = {}) => {
      o.onStatus?.('signing');
      const memo = opts.appId
        ? buildMemo({ app: opts.appId, extras: o.memoExtras, user: o.memo })
        : (o.memo ?? '');
      const json: EncodeObjectJson[] = msgs.map((m) => toEncodeObjectJson(m));
      const r = await provider.signAndBroadcast({ msgs: json, memo, fee: o.fee ?? 'auto' });
      if (r.code !== 0) {
        const known = parseChainError(
          r.rawLog ?? '',
          msgs.map((m) => m.typeUrl.split('.')[1] ?? ''),
        );
        throw new TxError({
          codespace: known?.codespace ?? '',
          code: known?.code ?? r.code,
          rawLog: r.rawLog ?? '',
          txHash: r.txHash,
        });
      }
      o.onStatus?.('pending', r.txHash);
      if (o.waitForInclusion === false) {
        return {
          txHash: r.txHash,
          height: r.height,
          code: 0,
          rawLog: r.rawLog ?? '',
          gasWanted: 0,
          gasUsed: null,
          sequence: '',
        };
      }
      const included = await waitForTx(opts.client, r.txHash, {
        watcher: opts.watcher,
        signal: o.signal,
      });
      if (included.code !== 0) {
        throw new TxError({
          codespace: included.codespace,
          code: included.code,
          rawLog: included.rawLog,
          txHash: included.hash,
        });
      }
      return {
        txHash: included.hash,
        height: included.height,
        code: 0,
        rawLog: included.rawLog,
        gasWanted: included.gasWanted,
        gasUsed: included.gasUsed,
        sequence: '',
      };
    },
  };
}

/** Decodes a provider pubKey (base64) to bytes. */
export const pubKeyBytes = (pubKey: string): Uint8Array => fromBase64(pubKey);
