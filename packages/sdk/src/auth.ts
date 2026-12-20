/**
 * Sign-in without a transaction (02 §6): ADR-036 `signArbitrary` over a strict message template.
 *
 * `verifyAdr036` is what the API server runs (P06): pure functions over noble + bech32, no
 * browser APIs, no CosmJS. Vector: packages/config/vectors/adr036.json.
 */
import { BRAND } from '@degen/config';
import type { Address, Session } from '@degen/types';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { addressKind, pubkeyToAddress } from './address.ts';
import { fromBase64, toBase64, utf8Encode } from './bytes.ts';
import { ValidationError, WalletError } from './errors.ts';

// ---------------------------------------------------------------- ADR-036

/** The amino sign doc of ADR-036 arbitrary data (chain id empty, account 0, no fee). */
export function adr036SignDoc(signer: Address, data: string | Uint8Array) {
  const bytes = typeof data === 'string' ? utf8Encode(data) : data;
  return {
    account_number: '0',
    chain_id: '',
    fee: { amount: [] as never[], gas: '0' },
    memo: '',
    msgs: [{ type: 'sign/MsgSignData', value: { data: toBase64(bytes), signer } }],
    sequence: '0',
  };
}

/** Canonical JSON (sorted keys, no spaces) of the sign doc: exactly what Keplr/Leap sign. */
export function adr036SignBytes(signer: Address, data: string | Uint8Array): Uint8Array {
  return utf8Encode(sortedJson(adr036SignDoc(signer, data)));
}

/** Escapes like Go's amino JSON / CosmJS `serializeSignDoc` (<, >, & as \\u00XX). */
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

/** Signs ADR-036 data with a raw secp256k1 key: 64-byte r‖s, low-S, base64. */
export function signAdr036(
  privateKey: Uint8Array,
  signer: Address,
  data: string | Uint8Array,
): string {
  const hash = sha256(adr036SignBytes(signer, data));
  return toBase64(secp256k1.sign(hash, privateKey, { prehash: false, lowS: true }));
}

export interface Adr036Proof {
  address: Address;
  /** base64 compressed secp256k1 public key */
  pubKey: string;
  /** base64 64-byte signature */
  signatureBase64: string;
  /** the signed data (for sign-in: the message text) */
  data: string | Uint8Array;
}

/**
 * Server-side check of an ADR-036 signature: the public key must belong to `address`, and the
 * signature must cover the sign doc of `data`. Returns false on any malformed input.
 */
export function verifyAdr036(proof: Adr036Proof): boolean {
  try {
    if (addressKind(proof.address) !== 'account') return false;
    const pub = fromBase64(proof.pubKey);
    const sig = fromBase64(proof.signatureBase64);
    if (pub.length !== 33 || sig.length !== 64) return false;
    if (pubkeyToAddress(pub) !== proof.address) return false;
    const hash = sha256(adr036SignBytes(proof.address, proof.data));
    // Low-S only, like the Cosmos SDK secp256k1 verifier (no malleable signatures).
    return secp256k1.verify(sig, hash, pub, { prehash: false, lowS: true });
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- sign-in message

export interface SignInFields {
  brand: string;
  host: string;
  address: Address;
  nonce: string;
  /** ISO 8601 */
  issued: string;
}

const LINE_RE = {
  brand: /^Sign in to (.+)$/,
  host: /^Domain: ([a-z0-9.-]+(?::\d{1,5})?)$/,
  address: /^Address: (\S+)$/,
  nonce: /^Nonce: ([A-Za-z0-9_-]{8,128})$/,
  issued: /^Issued: (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)$/,
} as const;

/** The strict template of 02 §6. */
export function buildSignInMessage(f: Omit<SignInFields, 'brand'> & { brand?: string }): string {
  return [
    `Sign in to ${f.brand ?? BRAND.name}`,
    `Domain: ${f.host}`,
    `Address: ${f.address}`,
    `Nonce: ${f.nonce}`,
    `Issued: ${f.issued}`,
  ].join('\n');
}

/** Parses a sign-in message; null unless it matches the template exactly (5 lines, no extras). */
export function parseSignInMessage(message: string): SignInFields | null {
  const keys = ['brand', 'host', 'address', 'nonce', 'issued'] as const;
  const lines = message.split('\n');
  if (lines.length !== keys.length) return null;
  const [brand, host, address, nonce, issued] = keys.map(
    (k, i) => LINE_RE[k].exec(lines[i] ?? '')?.[1],
  );
  if (!brand || !host || !address || !nonce || !issued) return null;
  if (addressKind(address) !== 'account') return null;
  if (Number.isNaN(Date.parse(issued))) return null;
  return { brand, host, address, nonce, issued };
}

/**
 * Client-side check before signing: the server's message must name our brand, the page host,
 * the connecting address, and be fresh. Signing anything else could be replayed elsewhere.
 */
export function checkSignInMessage(
  message: string,
  expect: { address: Address; host: string; nonce?: string; now?: number; maxAgeMs?: number },
): SignInFields {
  const f = parseSignInMessage(message);
  if (!f) throw new ValidationError('The sign-in message does not match the expected format');
  if (f.brand !== BRAND.name)
    throw new ValidationError('The sign-in message is for another network');
  if (f.host !== expect.host)
    throw new ValidationError(`The sign-in message is for ${f.host}, not ${expect.host}`);
  if (f.address !== expect.address)
    throw new ValidationError('The sign-in message is for another address');
  if (expect.nonce !== undefined && f.nonce !== expect.nonce)
    throw new ValidationError('The sign-in nonce does not match');
  const age = (expect.now ?? Date.now()) - Date.parse(f.issued);
  if (age > (expect.maxAgeMs ?? 5 * 60_000) || age < -60_000)
    throw new ValidationError('The sign-in message has expired');
  return f;
}

/** What `signIn` needs from a wallet and from the API (structural, so mocks are easy). */
export interface ArbitrarySigner {
  getAccount(): Promise<{ address: Address; pubKey: string }>;
  signArbitrary(data: string): Promise<{ signatureBase64: string; pubKey: string }>;
}
export interface AuthApi {
  authNonce(address: Address): Promise<{ nonce: string; message: string }>;
  authVerify(req: {
    address: Address;
    pubKey: string;
    signatureBase64: string;
    nonce: string;
  }): Promise<Session>;
}

/** Full sign-in: nonce → check the message → signArbitrary → verify → session (cookie set by the API). */
export async function signIn(
  signer: ArbitrarySigner,
  api: AuthApi,
  opts: { host?: string } = {},
): Promise<Session> {
  const { address } = await signer.getAccount();
  const host = opts.host ?? (typeof location !== 'undefined' ? location.host : undefined);
  if (!host) throw new WalletError('NO_HOST', 'signIn needs the page host outside the browser');
  const { nonce, message } = await api.authNonce(address);
  checkSignInMessage(message, { address, host, nonce });
  const { signatureBase64, pubKey } = await signer.signArbitrary(message);
  return api.authVerify({ address, pubKey, signatureBase64, nonce });
}
