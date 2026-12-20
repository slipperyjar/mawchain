/**
 * TEST ONLY keys of the bridge stand. Every key here is derived from fixed public bytes: anyone who
 * reads this file controls them. They exist only on the throwaway local networks of the stand.
 *
 *   attester i (1..3)  Degen operator mnemonic, EVM signer, Solana signer seed, EVM and Solana relayers
 *   guardian           Degen mnemonic, EVM key, Solana keypair (auto-pause in attester 1)
 *   user               EVM key, Solana keypair; the Degen side is `alice` of the localnet
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { entropyToMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { privateKeyToAddress } from 'viem/accounts';
import { LocalSigner } from '@degen/sdk/wallet';

const label = (s: string) => sha256(new TextEncoder().encode(`degen-bridge-stand:${s}`));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** BIP39 mnemonic from fixed entropy (TEST ONLY). */
export const testMnemonic = (name: string): string =>
  entropyToMnemonic(label(name).slice(0, 16), wordlist);

/** secp256k1 key from fixed bytes (TEST ONLY); sha256 output is below the curve order in practice. */
export const testEvmKey = (name: string): `0x${string}` => `0x${hex(label(name))}`;

/** ed25519 seed (32 bytes) from fixed bytes (TEST ONLY). */
export const testSeed = (name: string): Uint8Array => label(name);

/** solana-keygen 64-byte secret (seed ‖ public key). */
export function solanaSecret(seed: Uint8Array): Uint8Array {
  const out = new Uint8Array(64);
  out.set(seed, 0);
  out.set(ed25519.getPublicKey(seed), 32);
  return out;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = '';
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = `1${s}`;
  }
  return s;
}

export const solanaAddressOfSeed = (seed: Uint8Array): string => base58(ed25519.getPublicKey(seed));

/** Anvil dev account 0 (TEST ONLY, mnemonic "test test … junk"): deploys at nonces 0 and 1. */
export const ANVIL_DEPLOYER_KEY =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as const;

export interface AttesterKeys {
  index: number;
  mnemonic: string;
  operator: string;
  evmKey: `0x${string}`;
  evmSigner: `0x${string}`;
  solanaSeed: Uint8Array;
  solanaSigner: string;
  relayerEvmKey: `0x${string}`;
  relayerEvm: `0x${string}`;
  relayerSolanaSeed: Uint8Array;
  relayerSolana: string;
}

export function attesterKeys(index: number): AttesterKeys {
  const mnemonic = testMnemonic(`attester-${index}`);
  const evmKey = testEvmKey(`attester-${index}-evm`);
  const solanaSeed = testSeed(`attester-${index}-solana`);
  const relayerEvmKey = testEvmKey(`relayer-${index}-evm`);
  const relayerSolanaSeed = testSeed(`relayer-${index}-solana`);
  return {
    index,
    mnemonic,
    operator: LocalSigner.fromMnemonic(mnemonic).address,
    evmKey,
    evmSigner: privateKeyToAddress(evmKey),
    solanaSeed,
    solanaSigner: solanaAddressOfSeed(solanaSeed),
    relayerEvmKey,
    relayerEvm: privateKeyToAddress(relayerEvmKey),
    relayerSolanaSeed,
    relayerSolana: solanaAddressOfSeed(relayerSolanaSeed),
  };
}

export const ATTESTERS = [1, 2, 3].map(attesterKeys);
export const THRESHOLD = 2;

export const GUARDIAN = (() => {
  const mnemonic = testMnemonic('guardian');
  const evmKey = testEvmKey('guardian-evm');
  const solanaSeed = testSeed('guardian-solana');
  return {
    mnemonic,
    address: LocalSigner.fromMnemonic(mnemonic).address,
    evmKey,
    evm: privateKeyToAddress(evmKey),
    solanaSeed,
    solana: solanaAddressOfSeed(solanaSeed),
  };
})();

export const USER = (() => {
  const evmKey = testEvmKey('user-evm');
  const solanaSeed = testSeed('user-solana');
  return {
    evmKey,
    evm: privateKeyToAddress(evmKey),
    solanaSeed,
    solana: solanaAddressOfSeed(solanaSeed),
  };
})();

/** Localnet `alice` and `faucet` (chain/scripts/genesis/test-mnemonics.env, TEST ONLY). */
export const ALICE_MNEMONIC =
  'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash';
export const FAUCET_MNEMONIC =
  'brief hub rare copy crisp dinner exist tiger enforce cabin friend bind embark patrol resemble green noodle antique fly predict weather allow vendor napkin';

export { hex };
