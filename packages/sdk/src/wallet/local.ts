/**
 * Local key signer (private key or mnemonic) for trading wallets (P13), the bot (P18) and tests.
 * The key lives only in this object, in the user's browser or the bot process; nothing here
 * sends it anywhere. Implements CosmJS OfflineDirectSigner and OfflineAminoSigner.
 */
import type { OfflineAminoSigner, StdSignDoc, AminoSignResponse } from '@cosmjs/amino';
import type { AccountData, DirectSignResponse, OfflineDirectSigner } from '@cosmjs/proto-signing';
import { hdPath } from '@degen/config';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { HDKey } from '@scure/bip32';
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import type { SignDoc } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { SignDoc as SignDocType } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { pubkeyToAddress } from '../address.ts';
import { fromHex, toBase64, utf8Encode } from '../bytes.ts';
import { WalletError } from '../errors.ts';
import { signAdr036 } from '../auth.ts';

const PUBKEY_TYPE = 'tendermint/PubKeySecp256k1';

function sortedJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as object)
          .sort()
          .map((k) => [k, sort((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(sort(value))
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');
}

export class LocalSigner implements OfflineDirectSigner, OfflineAminoSigner {
  readonly address: string;
  readonly pubkey: Uint8Array;
  readonly #privateKey: Uint8Array;

  private constructor(privateKey: Uint8Array) {
    if (privateKey.length !== 32 || !secp256k1.utils.isValidSecretKey(privateKey)) {
      throw new WalletError('BAD_KEY', 'invalid secp256k1 private key');
    }
    this.#privateKey = privateKey;
    this.pubkey = secp256k1.getPublicKey(privateKey, true);
    this.address = pubkeyToAddress(this.pubkey);
  }

  /** From a 32-byte key (Uint8Array or hex). */
  static fromPrivateKey(key: Uint8Array | string): LocalSigner {
    const bytes = typeof key === 'string' ? fromHex(key.replace(/^0x/, '')) : new Uint8Array(key);
    return new LocalSigner(bytes);
  }

  /** From a BIP39 mnemonic at m/44'/118'/0'/0/{index} (01 §2.2). */
  static fromMnemonic(
    mnemonic: string,
    opts: { index?: number; passphrase?: string } = {},
  ): LocalSigner {
    const words = mnemonic.trim().split(/\s+/).join(' ');
    if (!validateMnemonic(words, wordlist))
      throw new WalletError('BAD_MNEMONIC', 'invalid mnemonic');
    const seed = mnemonicToSeedSync(words, opts.passphrase ?? '');
    const key = HDKey.fromMasterSeed(seed).derive(hdPath(opts.index ?? 0)).privateKey;
    if (!key) throw new WalletError('BAD_MNEMONIC', 'could not derive a key');
    return new LocalSigner(key);
  }

  /** A fresh 24-word mnemonic (the caller stores it encrypted, see `crypto.encryptSecret`). */
  static generateMnemonic(strength: 128 | 256 = 256): string {
    return generateMnemonic(wordlist, strength);
  }

  async getAccounts(): Promise<readonly AccountData[]> {
    return [{ address: this.address, algo: 'secp256k1', pubkey: this.pubkey }];
  }

  private sign(bytes: Uint8Array): Uint8Array {
    return secp256k1.sign(sha256(bytes), this.#privateKey, { prehash: false, lowS: true });
  }

  private stdSignature(sig: Uint8Array) {
    return {
      pub_key: { type: PUBKEY_TYPE, value: toBase64(this.pubkey) },
      signature: toBase64(sig),
    };
  }

  async signDirect(signerAddress: string, signDoc: SignDoc): Promise<DirectSignResponse> {
    if (signerAddress !== this.address)
      throw new WalletError('WRONG_SIGNER', `cannot sign for ${signerAddress}`);
    const bytes = SignDocType.encode(signDoc).finish();
    return { signed: signDoc, signature: this.stdSignature(this.sign(bytes)) };
  }

  async signAmino(signerAddress: string, signDoc: StdSignDoc): Promise<AminoSignResponse> {
    if (signerAddress !== this.address)
      throw new WalletError('WRONG_SIGNER', `cannot sign for ${signerAddress}`);
    return {
      signed: signDoc,
      signature: this.stdSignature(this.sign(utf8Encode(sortedJson(signDoc)))),
    };
  }

  /** ADR-036 signature of `data` (sign-in, 02 §6). */
  async signArbitrary(
    data: string | Uint8Array,
  ): Promise<{ signatureBase64: string; pubKey: string }> {
    return {
      signatureBase64: signAdr036(this.#privateKey, this.address, data),
      pubKey: toBase64(this.pubkey),
    };
  }

  /** An amino-only view (forces SIGN_MODE_LEGACY_AMINO_JSON, like Keplr with a Ledger). */
  aminoOnly(): OfflineAminoSigner {
    return { getAccounts: () => this.getAccounts(), signAmino: (a, d) => this.signAmino(a, d) };
  }
}
