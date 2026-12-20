/**
 * Key derivation and signers. A keyring is one secret: a BIP39 mnemonic (accounts at
 * m/44'/{COIN_TYPE}'/0'/0/{index}, 01 §2.2) or one raw secp256k1 private key. Derivation goes
 * through `LocalSigner` of `@degen/sdk`, the same code the bot and trading wallets use, so the
 * addresses match `degend keys add --recover --account <index>`.
 */
import { LocalSigner } from '@degen/sdk/wallet';
import { toBase64, fromHex, toHex } from '@degen/sdk/core';
import { WalletError } from '@degen/sdk/core';
import { normalizeMnemonic, isValidMnemonic } from './mnemonic.ts';

export type KeyringSecret =
  | { id: string; kind: 'mnemonic'; mnemonic: string; createdAt: number }
  | { id: string; kind: 'privateKey'; privateKeyHex: string; createdAt: number };

export interface DerivedAccount {
  address: string;
  /** base64 compressed secp256k1 public key */
  pubKey: string;
}

/** Signer for one account of a keyring (`index` is ignored for private-key keyrings). */
export function signerFor(secret: KeyringSecret, index: number): LocalSigner {
  if (secret.kind === 'mnemonic') return LocalSigner.fromMnemonic(secret.mnemonic, { index });
  return LocalSigner.fromPrivateKey(secret.privateKeyHex);
}

export function deriveAccount(secret: KeyringSecret, index: number): DerivedAccount {
  const s = signerFor(secret, index);
  return { address: s.address, pubKey: toBase64(s.pubkey) };
}

/** Validates and normalizes a typed private key: 64 hex characters, optional 0x prefix. */
export function parsePrivateKey(input: string): string {
  const hex = input.trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new WalletError('BAD_KEY', 'A private key is 64 hex characters');
  }
  // LocalSigner checks that the scalar is a valid secp256k1 key.
  LocalSigner.fromPrivateKey(fromHex(hex));
  return toHex(fromHex(hex));
}

export function parseMnemonic(input: string): string {
  const m = normalizeMnemonic(input);
  if (!isValidMnemonic(m)) {
    throw new WalletError('BAD_MNEMONIC', 'This is not a valid 12 or 24 word recovery phrase');
  }
  return m;
}

/** Random id for keyrings and accounts (not secret, just unique). */
export function newId(): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return toHex(b);
}
