/**
 * Password-based encryption of secrets (mnemonics, private keys) for the wallet (P08) and the
 * trading wallets (P12). Works in browsers, extensions, Web Workers and Node ≥ 20 through WebCrypto.
 *
 * Envelope v1 (JSON, every byte field is standard base64):
 *
 *   { "v": 1, "alg": "AES-256-GCM",
 *     "kdf": { "name": "PBKDF2-SHA256", "iterations": 600000 } | { "name": "scrypt", "N": 131072, "r": 8, "p": 1 },
 *     "salt": "<16 bytes>", "iv": "<12 bytes>", "ct": "<ciphertext ‖ 16-byte tag>" }
 *
 * The header (version, algorithm, KDF and its parameters) is bound to the ciphertext as AES-GCM
 * additional data, so editing any parameter makes decryption fail instead of silently weakening it.
 * Decryption refuses KDF parameters outside sane bounds, so a crafted envelope cannot make the
 * client burn minutes of CPU or gigabytes of memory.
 */
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { fromBase64, randomBytes, toBase64, utf8Decode, utf8Encode } from './bytes.ts';
import { CryptoError } from './errors.ts';

export const ENVELOPE_VERSION = 1;
export const PBKDF2_DEFAULT_ITERATIONS = 600_000;
export const PBKDF2_MIN_ITERATIONS = 100_000;
export const PBKDF2_MAX_ITERATIONS = 10_000_000;
export const SCRYPT_DEFAULT = { N: 2 ** 17, r: 8, p: 1 } as const;
const SCRYPT_MIN_N = 2 ** 14;
const SCRYPT_MAX_N = 2 ** 20;
const SCRYPT_MAX_R = 32;
const SCRYPT_MAX_P = 16;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type KdfParams =
  | { name: 'PBKDF2-SHA256'; iterations: number }
  | { name: 'scrypt'; N: number; r: number; p: number };

export interface SecretEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: KdfParams;
  salt: string;
  iv: string;
  ct: string;
}

export interface EncryptOptions {
  /** `pbkdf2` (default, native WebCrypto) or `scrypt` (@noble/hashes, memory-hard, slower in JS). */
  kdf?: 'pbkdf2' | 'scrypt';
  /** PBKDF2 iterations, at least 100 000. Default 600 000. */
  iterations?: number;
  /** scrypt cost; N must be a power of two between 2^14 and 2^20. Default N=2^17, r=8, p=1. */
  scrypt?: { N: number; r: number; p: number };
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new CryptoError('NO_WEBCRYPTO', 'WebCrypto is not available in this environment');
  return s;
}

/** Passwords are NFKC-normalized so the same visible password works across keyboards and OSes. */
function passwordBytes(password: string): Uint8Array {
  if (typeof password !== 'string' || password.length === 0) {
    throw new CryptoError('EMPTY_PASSWORD', 'Password is required');
  }
  return utf8Encode(password.normalize('NFKC'));
}

function isPowerOfTwo(n: number): boolean {
  return Number.isSafeInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function checkKdf(kdf: KdfParams): KdfParams {
  if (kdf.name === 'PBKDF2-SHA256') {
    const it = kdf.iterations;
    if (!Number.isSafeInteger(it) || it < PBKDF2_MIN_ITERATIONS || it > PBKDF2_MAX_ITERATIONS) {
      throw new CryptoError(
        'BAD_KDF',
        `PBKDF2 iterations must be between ${PBKDF2_MIN_ITERATIONS} and ${PBKDF2_MAX_ITERATIONS}`,
      );
    }
    return { name: kdf.name, iterations: it };
  }
  if (kdf.name === 'scrypt') {
    const { N, r, p } = kdf;
    if (!isPowerOfTwo(N) || N < SCRYPT_MIN_N || N > SCRYPT_MAX_N) {
      throw new CryptoError('BAD_KDF', 'scrypt N must be a power of two between 2^14 and 2^20');
    }
    if (!Number.isSafeInteger(r) || r < 1 || r > SCRYPT_MAX_R)
      throw new CryptoError('BAD_KDF', 'scrypt r is out of range');
    if (!Number.isSafeInteger(p) || p < 1 || p > SCRYPT_MAX_P)
      throw new CryptoError('BAD_KDF', 'scrypt p is out of range');
    return { name: kdf.name, N, r, p };
  }
  throw new CryptoError('BAD_KDF', 'Unsupported key derivation function');
}

/** Canonical header string used as AES-GCM additional data. */
function headerAad(kdf: KdfParams): Uint8Array {
  const params =
    kdf.name === 'PBKDF2-SHA256' ? `i=${kdf.iterations}` : `N=${kdf.N};r=${kdf.r};p=${kdf.p}`;
  return utf8Encode(`degen-secret;v=${ENVELOPE_VERSION};alg=AES-256-GCM;kdf=${kdf.name};${params}`);
}

/** WebCrypto wants ArrayBuffer-backed views; copying also detaches us from caller-owned buffers. */
function buf(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(b.length));
  out.set(b);
  return out;
}

async function deriveKey(password: string, salt: Uint8Array, kdf: KdfParams): Promise<CryptoKey> {
  const pw = passwordBytes(password);
  const s = subtle();
  try {
    if (kdf.name === 'PBKDF2-SHA256') {
      const base = await s.importKey('raw', buf(pw), 'PBKDF2', false, ['deriveKey']);
      return await s.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt: buf(salt), iterations: kdf.iterations },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );
    }
    const raw = await scryptAsync(pw, salt, {
      N: kdf.N,
      r: kdf.r,
      p: kdf.p,
      dkLen: 32,
      maxmem: 1024 * kdf.N * kdf.r + 1024 * 1024,
    });
    try {
      return await s.importKey('raw', buf(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    } finally {
      raw.fill(0);
    }
  } finally {
    pw.fill(0);
  }
}

/**
 * Encrypts `secret` (string → UTF-8, or raw bytes) with a key derived from `password`.
 * Returns a JSON-serializable envelope; store it as is (localStorage, IndexedDB, extension storage).
 */
export async function encryptSecret(
  secret: string | Uint8Array,
  password: string,
  options: EncryptOptions = {},
): Promise<SecretEnvelope> {
  const kdf = checkKdf(
    options.kdf === 'scrypt'
      ? { name: 'scrypt', ...(options.scrypt ?? SCRYPT_DEFAULT) }
      : { name: 'PBKDF2-SHA256', iterations: options.iterations ?? PBKDF2_DEFAULT_ITERATIONS },
  );
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(password, salt, kdf);
  const plain = typeof secret === 'string' ? utf8Encode(secret) : buf(secret);
  try {
    const ct = await subtle().encrypt(
      {
        name: 'AES-GCM',
        iv: buf(iv),
        additionalData: buf(headerAad(kdf)),
        tagLength: TAG_BYTES * 8,
      },
      key,
      buf(plain),
    );
    return {
      v: 1,
      alg: 'AES-256-GCM',
      kdf,
      salt: toBase64(salt),
      iv: toBase64(iv),
      ct: toBase64(new Uint8Array(ct)),
    };
  } finally {
    plain.fill(0);
  }
}

function decodeField(value: unknown, name: string, length?: number): Uint8Array {
  if (typeof value !== 'string')
    throw new CryptoError('BAD_ENVELOPE', `Envelope field "${name}" is missing`);
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(value);
  } catch {
    throw new CryptoError('BAD_ENVELOPE', `Envelope field "${name}" is not base64`);
  }
  if (length !== undefined && bytes.length !== length) {
    throw new CryptoError('BAD_ENVELOPE', `Envelope field "${name}" must be ${length} bytes`);
  }
  return bytes;
}

/** Parses and validates an envelope (object or its JSON string) without decrypting it. */
export function parseEnvelope(input: unknown): SecretEnvelope {
  let obj: unknown = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch {
      throw new CryptoError('BAD_ENVELOPE', 'Envelope is not valid JSON');
    }
  }
  if (typeof obj !== 'object' || obj === null)
    throw new CryptoError('BAD_ENVELOPE', 'Envelope must be an object');
  const e = obj as Record<string, unknown>;
  if (e.v !== ENVELOPE_VERSION)
    throw new CryptoError('UNSUPPORTED_VERSION', `Unsupported envelope version: ${String(e.v)}`);
  if (e.alg !== 'AES-256-GCM') throw new CryptoError('BAD_ENVELOPE', 'Unsupported cipher');
  if (typeof e.kdf !== 'object' || e.kdf === null)
    throw new CryptoError('BAD_ENVELOPE', 'Envelope field "kdf" is missing');
  const kdf = checkKdf(e.kdf as KdfParams);
  decodeField(e.salt, 'salt', SALT_BYTES);
  decodeField(e.iv, 'iv', IV_BYTES);
  const ct = decodeField(e.ct, 'ct');
  if (ct.length < TAG_BYTES) throw new CryptoError('BAD_ENVELOPE', 'Ciphertext is too short');
  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf,
    salt: e.salt as string,
    iv: e.iv as string,
    ct: e.ct as string,
  };
}

/**
 * Decrypts an envelope to raw bytes. Throws `CryptoError('DECRYPT_FAILED')` for a wrong password or
 * a tampered envelope (AES-GCM cannot tell the two apart). Zero the result after use.
 */
export async function decryptSecret(
  envelope: SecretEnvelope | string,
  password: string,
): Promise<Uint8Array> {
  const e = parseEnvelope(envelope);
  const key = await deriveKey(password, fromBase64(e.salt), e.kdf);
  try {
    const plain = await subtle().decrypt(
      {
        name: 'AES-GCM',
        iv: buf(fromBase64(e.iv)),
        additionalData: buf(headerAad(e.kdf)),
        tagLength: TAG_BYTES * 8,
      },
      key,
      buf(fromBase64(e.ct)),
    );
    return new Uint8Array(plain);
  } catch {
    throw new CryptoError('DECRYPT_FAILED', 'Wrong password or corrupted data');
  }
}

/** Same as {@link decryptSecret}, decoding the plaintext as UTF-8 (mnemonics, hex keys). */
export async function decryptSecretText(
  envelope: SecretEnvelope | string,
  password: string,
): Promise<string> {
  const bytes = await decryptSecret(envelope, password);
  try {
    return utf8Decode(bytes);
  } finally {
    bytes.fill(0);
  }
}

/** Re-encrypts with a new password (and optionally new KDF settings) without exposing the secret to the caller. */
export async function changePassword(
  envelope: SecretEnvelope | string,
  oldPassword: string,
  newPassword: string,
  options: EncryptOptions = {},
): Promise<SecretEnvelope> {
  const bytes = await decryptSecret(envelope, oldPassword);
  try {
    return await encryptSecret(bytes, newPassword, options);
  } finally {
    bytes.fill(0);
  }
}
