/**
 * Trading-wallet vault (P13 §1). Each trading wallet is a random secp256k1 key (`@noble/curves`)
 * encrypted with the terminal password through `@degen/sdk/crypto` (AES-256-GCM, PBKDF2-SHA256
 * 600 000 iterations) and stored in IndexedDB. Up to 5 wallets share one password.
 *
 * The vault never keeps a password or a decrypted key: `unlock` hands the raw keys to the caller
 * (the in-memory session of this tab) and forgets them. Keys never leave the browser: nothing here
 * talks to the network.
 */
import { secp256k1 } from '@noble/curves/secp256k1.js';
import {
  CryptoError,
  cleanText,
  LocalSigner,
  decryptSecret,
  encryptSecret,
  fromHex,
  toHex,
  type EncryptOptions,
  type SecretEnvelope,
} from '@degen/sdk';
import type { Address } from '@degen/types';
import type { KeyValueStore } from './kv';

export const MAX_TRADING_WALLETS = 5;
export const MIN_PASSWORD_LENGTH = 8;
export const VAULT_KEY = 'trading-vault';
export const LABEL_MAX = 20;

export interface WalletMeta {
  id: string;
  label: string;
  address: Address;
  createdAt: number;
  source: 'created' | 'imported';
}

interface StoredWallet extends WalletMeta {
  envelope: SecretEnvelope;
}

interface VaultFile {
  v: 1;
  wallets: StoredWallet[];
}

export interface UnlockedKey {
  meta: WalletMeta;
  /** 32 bytes; the caller zeroes it after building its signer */
  privateKey: Uint8Array;
}

export class VaultError extends Error {
  constructor(
    readonly code:
      'WRONG_PASSWORD' | 'WEAK_PASSWORD' | 'FULL' | 'BAD_KEY' | 'DUPLICATE' | 'NOT_FOUND' | 'EMPTY',
    message: string,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

const strip = ({ envelope: _e, ...meta }: StoredWallet): WalletMeta => meta;

function newId(): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return toHex(b);
}

/** Labels are user text shown back in the UI: no control, bidi or zero-width characters, short. */
export function cleanWalletLabel(label: string, fallback: string): string {
  return cleanText(label, LABEL_MAX) || fallback.slice(0, LABEL_MAX);
}

/** A private key typed or pasted by the user: 64 hex characters, optional 0x. */
export function parsePrivateKey(input: string): Uint8Array {
  const hex = input.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex))
    throw new VaultError('BAD_KEY', 'A private key is 64 hex characters');
  const bytes = fromHex(hex);
  if (!secp256k1.utils.isValidSecretKey(bytes)) {
    bytes.fill(0);
    throw new VaultError('BAD_KEY', 'Not a valid secp256k1 private key');
  }
  return bytes;
}

export function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new VaultError(
      'WEAK_PASSWORD',
      `Use at least ${MIN_PASSWORD_LENGTH} characters for the terminal password`,
    );
}

export class TradingVault {
  constructor(
    private readonly store: KeyValueStore,
    /** KDF options of new envelopes (tests lower the iterations; never below the SDK minimum) */
    private readonly kdf: EncryptOptions = {},
  ) {}

  private async read(): Promise<VaultFile> {
    const f = await this.store.get<VaultFile>(VAULT_KEY);
    return f && f.v === 1 && Array.isArray(f.wallets) ? f : { v: 1, wallets: [] };
  }

  private write(f: VaultFile): Promise<void> {
    return this.store.set(VAULT_KEY, f);
  }

  async list(): Promise<WalletMeta[]> {
    return (await this.read()).wallets.map(strip);
  }

  /** Decrypts one envelope: the password check of every vault operation. */
  private async open(w: StoredWallet, password: string): Promise<Uint8Array> {
    try {
      return await decryptSecret(w.envelope, password);
    } catch (e) {
      if (e instanceof CryptoError && e.code === 'DECRYPT_FAILED')
        throw new VaultError('WRONG_PASSWORD', 'Wrong password');
      throw e;
    }
  }

  /** With wallets in the vault the password must be the vault's; the first wallet sets it. */
  private async verify(f: VaultFile, password: string): Promise<void> {
    const first = f.wallets[0];
    if (!first) {
      checkPassword(password);
      return;
    }
    (await this.open(first, password)).fill(0);
  }

  private async add(
    key: Uint8Array,
    label: string,
    password: string,
    source: WalletMeta['source'],
  ): Promise<UnlockedKey> {
    const f = await this.read();
    if (f.wallets.length >= MAX_TRADING_WALLETS)
      throw new VaultError('FULL', `Up to ${MAX_TRADING_WALLETS} trading wallets`);
    await this.verify(f, password);
    const address = LocalSigner.fromPrivateKey(key).address as Address;
    if (f.wallets.some((w) => w.address === address))
      throw new VaultError('DUPLICATE', 'This wallet is already in the terminal');
    const meta: WalletMeta = {
      id: newId(),
      label: cleanWalletLabel(label, `Wallet ${f.wallets.length + 1}`),
      address,
      createdAt: Date.now(),
      source,
    };
    const envelope = await encryptSecret(key, password, this.kdf);
    await this.write({ v: 1, wallets: [...f.wallets, { ...meta, envelope }] });
    return { meta, privateKey: key };
  }

  /** A fresh random key. Returns it for the session; the caller zeroes it. */
  create(label: string, password: string): Promise<UnlockedKey> {
    return this.add(secp256k1.utils.randomSecretKey(), label, password, 'created');
  }

  /** Imports a private key (hex). */
  async importKey(hex: string, label: string, password: string): Promise<UnlockedKey> {
    const key = parsePrivateKey(hex);
    try {
      return await this.add(key, label, password, 'imported');
    } catch (e) {
      key.fill(0);
      throw e;
    }
  }

  /** Decrypts every wallet (in parallel). One wrong envelope means a wrong password. */
  async unlock(password: string): Promise<UnlockedKey[]> {
    const f = await this.read();
    if (f.wallets.length === 0) throw new VaultError('EMPTY', 'Create a trading wallet first');
    const keys = await Promise.allSettled(f.wallets.map((w) => this.open(w, password)));
    if (keys.some((k) => k.status === 'rejected')) {
      for (const k of keys) if (k.status === 'fulfilled') k.value.fill(0);
      const bad = keys.find((k) => k.status === 'rejected') as PromiseRejectedResult;
      throw bad.reason;
    }
    return f.wallets.map((w, i) => ({
      meta: strip(w),
      privateKey: (keys[i] as PromiseFulfilledResult<Uint8Array>).value,
    }));
  }

  /** The private key as hex, after the password is entered again (P13 §1 Export). */
  async exportKey(id: string, password: string): Promise<string> {
    const w = (await this.read()).wallets.find((x) => x.id === id);
    if (!w) throw new VaultError('NOT_FOUND', 'No such wallet');
    const key = await this.open(w, password);
    try {
      return toHex(key);
    } finally {
      key.fill(0);
    }
  }

  async rename(id: string, label: string): Promise<WalletMeta> {
    const f = await this.read();
    const w = f.wallets.find((x) => x.id === id);
    if (!w) throw new VaultError('NOT_FOUND', 'No such wallet');
    w.label = cleanWalletLabel(label, w.label);
    await this.write(f);
    return strip(w);
  }

  /** Deletes a wallet for good; the password guards against a slip of the finger. */
  async remove(id: string, password: string): Promise<void> {
    const f = await this.read();
    const w = f.wallets.find((x) => x.id === id);
    if (!w) throw new VaultError('NOT_FOUND', 'No such wallet');
    (await this.open(w, password)).fill(0);
    await this.write({ v: 1, wallets: f.wallets.filter((x) => x.id !== id) });
  }

  /**
   * Deletes every wallet without a password: the way out after a forgotten password. Keys that were
   * never exported are gone for good, and so is whatever they hold.
   */
  async erase(): Promise<void> {
    await this.store.remove(VAULT_KEY);
  }
}
