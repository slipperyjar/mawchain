/**
 * Bech32 addresses (01 §2): accounts are 20 bytes, Token Addresses (TA) and Collection Addresses
 * 32 bytes, validators use the valoper prefix. The prefix comes from chain.json.
 */
import { bech32 } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { BECH32 } from '@degen/config';
import { AddressError } from './errors.ts';

export const ADDRESS_LENGTH = 20;
export const TA_LENGTH = 32;
/** bech32 character set (BIP-173). */
export const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

export type AddressKind = 'account' | 'ta' | 'valoper';

export interface DecodedBech32 {
  prefix: string;
  data: Uint8Array;
}

/** Decodes a bech32 string (either case, not mixed). Throws AddressError. */
export function fromBech32(address: string): DecodedBech32 {
  const s = address.trim();
  const sep = s.lastIndexOf('1');
  if (sep < 1) throw new AddressError('NOT_BECH32', `"${clip(s)}" is not a bech32 address`);
  try {
    const { prefix, words } = bech32.decode(s as `${string}1${string}`, 128);
    return { prefix, data: bech32.fromWords(words) };
  } catch (e) {
    throw new AddressError('NOT_BECH32', `"${clip(s)}" is not a valid bech32 address`, {
      cause: e,
    });
  }
}

/** Encodes bytes as bech32 (default prefix: the account prefix from chain.json). */
export function toBech32(data: Uint8Array, prefix: string = BECH32.accAddr): string {
  return bech32.encode(prefix, bech32.toWords(data), 128);
}

function clip(s: string): string {
  return s.length > 80 ? `${s.slice(0, 77)}…` : s;
}

function decodeOrNull(s: string): DecodedBech32 | null {
  try {
    return fromBech32(s);
  } catch {
    return null;
  }
}

/** Which kind of our addresses the string is, or null. */
export function addressKind(s: string): AddressKind | null {
  const d = decodeOrNull(s);
  if (!d) return null;
  if (d.prefix === BECH32.accAddr && d.data.length === ADDRESS_LENGTH) return 'account';
  if (d.prefix === BECH32.accAddr && d.data.length === TA_LENGTH) return 'ta';
  if (d.prefix === BECH32.valAddr && d.data.length === ADDRESS_LENGTH) return 'valoper';
  return null;
}

/** An account address `maw1…` of 20 bytes. */
export const isAddress = (s: string): boolean => addressKind(s) === 'account';
/** A Token Address (32 bytes, 01 §2.3). Collection Addresses (01 §2.4) have the same shape. */
export const isTA = (s: string): boolean => addressKind(s) === 'ta';
/** A validator operator address `mawvaloper1…`. */
export const isValoper = (s: string): boolean => addressKind(s) === 'valoper';

/**
 * Module accounts of the chain: the SDK's and the protocol accounts of 01 §2.5. A module account
 * address is `bech32(sha256(name)[:20])`, like `authtypes.NewModuleAddress`. It is a 20-byte
 * account address, but no key signs for it: x/bank refuses most transfers into these accounts, and
 * a bridge deposit to one cannot be minted (it stays locked on the other network).
 */
export const MODULE_ACCOUNT_NAMES = [
  'fee_collector',
  'distribution',
  'mint',
  'bonded_tokens_pool',
  'not_bonded_tokens_pool',
  'gov',
  'transfer',
  'nft',
  'token',
  'launchpad',
  'amm',
  'names',
  'nftlaunch',
  'nftmarket',
  'bridge',
  'treasury',
  'burn',
] as const;

/** Address of a module account by name (default prefix: the account prefix from chain.json). */
export function moduleAddress(name: string, prefix: string = BECH32.accAddr): string {
  return toBech32(sha256(new TextEncoder().encode(name)).slice(0, ADDRESS_LENGTH), prefix);
}

let moduleAddresses: Map<string, string> | null = null;

/** The module name when `s` is the address of one of the chain's module accounts, else null. */
export function moduleAccountName(s: string): string | null {
  const d = decodeOrNull(s);
  if (!d || d.prefix !== BECH32.accAddr || d.data.length !== ADDRESS_LENGTH) return null;
  moduleAddresses ??= new Map(MODULE_ACCOUNT_NAMES.map((n) => [moduleAddress(n), n]));
  return moduleAddresses.get(toBech32(d.data)) ?? null;
}

/** Lowercase canonical form of a valid address of any of our kinds. Throws AddressError. */
export function normalizeAddress(s: string): string {
  const d = fromBech32(s);
  return toBech32(d.data, d.prefix);
}

/**
 * Throws a precise AddressError unless `s` is an address of `kind`:
 * `IS_TOKEN_ADDRESS` for a TA where a wallet is expected (the classic copy-paste mistake),
 * `WRONG_PREFIX` for another chain, `WRONG_LENGTH`, `NOT_BECH32`.
 */
export function assertAddress(s: string, kind: AddressKind = 'account'): void {
  const d = fromBech32(s);
  const wantPrefix = kind === 'valoper' ? BECH32.valAddr : BECH32.accAddr;
  if (d.prefix !== wantPrefix) {
    throw new AddressError('WRONG_PREFIX', `expected a ${wantPrefix}1… address, got ${d.prefix}1…`);
  }
  const wantLen = kind === 'ta' ? TA_LENGTH : ADDRESS_LENGTH;
  if (d.data.length === wantLen) return;
  if (kind === 'account' && d.data.length === TA_LENGTH) {
    throw new AddressError('IS_TOKEN_ADDRESS', 'That is a token address. Send to a wallet');
  }
  throw new AddressError(
    'WRONG_LENGTH',
    `expected ${wantLen} bytes for ${kind === 'ta' ? 'a token' : 'an account'} address, got ${d.data.length}`,
  );
}

/** Raw bytes of an address (any kind). */
export function addressBytes(s: string): Uint8Array {
  return fromBech32(s).data;
}

/** Account address of a compressed secp256k1 public key: bech32(ripemd160(sha256(pubkey))). */
export function pubkeyToAddress(pubkey: Uint8Array, prefix: string = BECH32.accAddr): string {
  if (pubkey.length !== 33) {
    throw new AddressError(
      'BAD_PUBKEY',
      `compressed secp256k1 key has 33 bytes, got ${pubkey.length}`,
    );
  }
  return toBech32(ripemd160(sha256(pubkey)), prefix);
}

/** Validator operator address of an account address (same bytes, valoper prefix). */
export function toValoper(address: string): string {
  return toBech32(fromBech32(address).data, BECH32.valAddr);
}

/**
 * `maw1qx8k…k9p4`: prefix + `1` + 4 chars + `…` + last 4 (03 §6). Other strings: 6…4.
 * Works for accounts, TAs and valopers.
 */
export function shorten(address: string, prefix: string = BECH32.prefix): string {
  for (const p of [`${BECH32.valAddr}1`, `${prefix}1`]) {
    if (address.startsWith(p) && address.length > p.length + 9) {
      return `${p}${address.slice(p.length, p.length + 4)}…${address.slice(-4)}`;
    }
  }
  return shortHash(address);
}

/** `A1B2C3…F9E8` for tx hashes and other long ids. */
export function shortHash(hash: string, head = 6, tail = 4): string {
  if (hash.length <= head + tail + 1) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}
