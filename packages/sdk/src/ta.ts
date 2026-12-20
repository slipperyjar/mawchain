/**
 * Token Addresses (01 §2.3) and Collection Addresses (01 §2.4):
 *
 *   TA_bytes   = sha256("{codename}:ta:v1"   || creator(20) || salt(32))   → bech32
 *   COLL_bytes = sha256("{codename}:coll:v1" || creator(20) || salt(32))   → bech32
 *
 * `grindSalt` searches a salt whose TA ends with the launchpad's `required_ta_suffix`, with the
 * same walk as the chain CLI (x/launchpad/types/salt.go): 32 random bytes, then counting up in
 * the last 8 bytes. In the browser run it in a Web Worker (`@degen/sdk/ta/worker`).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { CHAIN } from '@degen/config';
import { ADDRESS_LENGTH, BECH32_CHARSET, addressBytes, isTA, toBech32 } from './address.ts';
import { concatBytes, fromHex, randomBytes, toHex, utf8Encode } from './bytes.ts';
import { AddressError, DegenError } from './errors.ts';

export const SALT_LENGTH = 32;
/** Longest suffix the chain accepts (x/launchpad MaxTASuffixLen). */
export const MAX_TA_SUFFIX_LENGTH = 4;
/** Default give-up point of grindSalt: 2^24 tries (512× the expected 32^3 for 3 characters). */
export const DEFAULT_GRIND_MAX_TRIES = 1 << 24;

const TA_DOMAIN = utf8Encode(`${CHAIN.codename}:ta:v1`);
const COLL_DOMAIN = utf8Encode(`${CHAIN.codename}:coll:v1`);
const TOKEN_DENOM_PREFIX = 't/';

function creatorBytes(creator: string | Uint8Array): Uint8Array {
  const b = typeof creator === 'string' ? addressBytes(creator) : creator;
  if (b.length !== ADDRESS_LENGTH) {
    throw new AddressError(
      'WRONG_LENGTH',
      `creator must be a 20-byte account, got ${b.length} bytes`,
    );
  }
  return b;
}

function saltBytes(salt: string | Uint8Array): Uint8Array {
  const b = typeof salt === 'string' ? fromHex(salt) : salt;
  if (b.length !== SALT_LENGTH) {
    throw new DegenError('INVALID_SALT', `salt must be ${SALT_LENGTH} bytes, got ${b.length}`);
  }
  return b;
}

/** Raw 32 bytes of the TA of (creator, salt). */
export function deriveTABytes(creator: string | Uint8Array, salt: string | Uint8Array): Uint8Array {
  return sha256(concatBytes(TA_DOMAIN, creatorBytes(creator), saltBytes(salt)));
}

/** TA of (creator, salt): bech32 of 32 bytes. `salt` is bytes or hex. */
export function deriveTA(creator: string | Uint8Array, salt: string | Uint8Array): string {
  return toBech32(deriveTABytes(creator, salt));
}

/** Collection Address (x/nft class_id) of (creator, salt), 01 §2.4. */
export function deriveCollectionAddress(
  creator: string | Uint8Array,
  salt: string | Uint8Array,
): string {
  return toBech32(sha256(concatBytes(COLL_DOMAIN, creatorBytes(creator), saltBytes(salt))));
}

/** Deterministic salt of a bridged asset: sha256("bridge:" + chain + ":" + address). */
export function bridgeSalt(originChain: string, originAddress: string): Uint8Array {
  return sha256(utf8Encode(`bridge:${originChain}:${originAddress}`));
}

/** Module account of x/bridge: the first 20 bytes of sha256("bridge") (Cosmos SDK module address). */
export function bridgeModuleAddress(): string {
  return toBech32(sha256(utf8Encode('bridge')).slice(0, ADDRESS_LENGTH));
}

/**
 * Wrapped token of a bridged asset, as x/bridge derives it: TA(bridge module, bridgeSalt). `originAddress` is the
 * EIP-55 token address (the zero address for ETH) or the base58 SPL mint (`111…1` for SOL), exactly as in bridge.json.
 */
export function bridgeTA(originChain: string, originAddress: string): string {
  return deriveTA(bridgeModuleAddress(), bridgeSalt(originChain, originAddress));
}

/** Deterministic salt of an external (IBC) asset: sha256("external:" + denom). */
export function externalSalt(denom: string): Uint8Array {
  return sha256(utf8Encode(`external:${denom}`));
}

/** x/bank denom of a token: `t/{TA}`. */
export function denomFromTA(ta: string): string {
  if (!isTA(ta)) throw new AddressError('NOT_A_TA', `"${ta}" is not a token address`);
  return `${TOKEN_DENOM_PREFIX}${ta.toLowerCase()}`;
}

/** TA of a `t/{TA}` denom, or null for any other denom. */
export function taFromDenom(denom: string): string | null {
  if (!denom.startsWith(TOKEN_DENOM_PREFIX)) return null;
  const ta = denom.slice(TOKEN_DENOM_PREFIX.length);
  return isTA(ta) ? ta : null;
}

/** True for a `t/{TA}` denom. */
export const isTokenDenom = (denom: string): boolean => taFromDenom(denom) !== null;

/** LP denom of a pool: `amm/{id}` (01 §7). */
export function lpDenom(poolId: number | bigint | string): string {
  const id = BigInt(poolId);
  if (id < 1n) throw new DegenError('INVALID_POOL_ID', `pool id must be positive, got ${id}`);
  return `amm/${id}`;
}

/** Pool id of an `amm/{id}` LP denom, or null. */
export function poolIdFromLpDenom(denom: string): number | null {
  const m = /^amm\/([1-9]\d*)$/.exec(denom);
  return m ? Number(m[1]) : null;
}

/** Whether a TA ends with the required suffix (empty suffix: always true), as x/launchpad checks. */
export function hasTASuffix(ta: string, suffix: string): boolean {
  return ta.endsWith(suffix);
}

/** Throws unless `suffix` is at most 4 characters of the bech32 alphabet. */
export function validateTASuffix(suffix: string): void {
  if (suffix.length > MAX_TA_SUFFIX_LENGTH) {
    throw new DegenError(
      'INVALID_SUFFIX',
      `TA suffix "${suffix}": at most ${MAX_TA_SUFFIX_LENGTH} characters`,
    );
  }
  for (const ch of suffix) {
    if (!BECH32_CHARSET.includes(ch)) {
      throw new DegenError(
        'INVALID_SUFFIX',
        `TA suffix "${suffix}": "${ch}" is not a bech32 character`,
      );
    }
  }
}

export interface GrindResult {
  salt: Uint8Array;
  saltHex: string;
  ta: string;
  tries: number;
}

/** What a grind worker or the in-thread loop reports. */
export interface GrindStep {
  /** found salt, or null when this chunk had none */
  result: GrindResult | null;
  /** tries done so far in total */
  tries: number;
}

/**
 * Pure, resumable search used by grindSalt and the worker: tries `count` salts starting at
 * `offset` from the 32-byte `start` (counting up in its last 8 bytes, wrapping like a uint64).
 */
export function grindChunk(
  creator: Uint8Array,
  suffix: string,
  start: Uint8Array,
  offset: number,
  count: number,
): GrindStep {
  const buf = concatBytes(TA_DOMAIN, creator, start);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tail = buf.length - 8;
  const base = view.getBigUint64(tail, false);
  for (let i = 0; i < count; i++) {
    const n = offset + i;
    view.setBigUint64(tail, BigInt.asUintN(64, base + BigInt(n)), false);
    const ta = toBech32(sha256(buf));
    if (ta.endsWith(suffix)) {
      const salt = buf.slice(buf.length - SALT_LENGTH);
      return { result: { salt, saltHex: toHex(salt), ta, tries: n + 1 }, tries: n + 1 };
    }
  }
  return { result: null, tries: offset + count };
}

/** Message protocol of `@degen/sdk/ta/worker`. */
export type GrindWorkerRequest =
  | {
      type: 'grind';
      id: number;
      creatorHex: string;
      suffix: string;
      startHex: string;
      maxTries: number;
    }
  | { type: 'cancel'; id: number };
export type GrindWorkerResponse =
  | { type: 'progress'; id: number; tries: number }
  | { type: 'done'; id: number; saltHex: string; ta: string; tries: number }
  | { type: 'error'; id: number; code: string; message: string };

/** The part of the Worker API grindSalt uses (a DOM Worker, a worker_threads adapter, a mock). */
export interface GrindWorkerLike {
  postMessage(msg: GrindWorkerRequest): void;
  addEventListener(type: 'message', cb: (ev: { data: GrindWorkerResponse }) => void): void;
  removeEventListener(type: 'message', cb: (ev: { data: GrindWorkerResponse }) => void): void;
}

export interface GrindOptions {
  signal?: AbortSignal;
  /** called with the number of tries so far, every few thousand tries */
  onProgress?: (tries: number) => void;
  /** default 2^24 */
  maxTries?: number;
  /** 32 starting bytes (default: random) — tests pass a fixed value */
  start?: Uint8Array;
  /** run in this worker (see `@degen/sdk/ta/worker`) instead of the current thread */
  worker?: GrindWorkerLike;
  /** tries between progress reports and yields to the event loop (default 4096) */
  chunk?: number;
}

let grindIds = 0;

function abortError(): DOMException {
  return new DOMException('salt search aborted', 'AbortError');
}

/**
 * Finds a salt whose TA ends with `suffix` (01 §2.3). Without `worker` it runs in the current
 * thread in chunks and yields between them, so a page stays responsive; with `worker` the loop
 * runs off the main thread. Rejects with DegenError `ErrTaSuffix` after `maxTries`, with an
 * AbortError when `signal` aborts.
 */
export async function grindSalt(
  creator: string | Uint8Array,
  suffix: string,
  opts: GrindOptions = {},
): Promise<GrindResult> {
  validateTASuffix(suffix);
  const c = creatorBytes(creator);
  const start = opts.start ? saltBytes(opts.start) : randomBytes(SALT_LENGTH);
  const maxTries = opts.maxTries ?? DEFAULT_GRIND_MAX_TRIES;
  const chunk = Math.max(1, opts.chunk ?? 4096);
  if (opts.signal?.aborted) throw abortError();
  const exhausted = () =>
    new DegenError('ErrTaSuffix', `no salt with suffix "${suffix}" in ${maxTries} tries`);

  if (opts.worker) {
    const worker = opts.worker;
    const id = ++grindIds;
    return new Promise<GrindResult>((resolve, reject) => {
      const onAbort = () => {
        cleanup();
        worker.postMessage({ type: 'cancel', id });
        reject(abortError());
      };
      const onMessage = (ev: { data: GrindWorkerResponse }) => {
        const m = ev.data;
        if (m.id !== id) return;
        if (m.type === 'progress') {
          opts.onProgress?.(m.tries);
          return;
        }
        cleanup();
        if (m.type === 'done') {
          resolve({ salt: fromHex(m.saltHex), saltHex: m.saltHex, ta: m.ta, tries: m.tries });
        } else {
          reject(m.code === 'ErrTaSuffix' ? exhausted() : new DegenError(m.code, m.message));
        }
      };
      const cleanup = () => {
        worker.removeEventListener('message', onMessage);
        opts.signal?.removeEventListener('abort', onAbort);
      };
      worker.addEventListener('message', onMessage);
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      worker.postMessage({
        type: 'grind',
        id,
        creatorHex: toHex(c),
        suffix,
        startHex: toHex(start),
        maxTries,
      });
    });
  }

  let done = 0;
  while (done < maxTries) {
    const step = grindChunk(c, suffix, start, done, Math.min(chunk, maxTries - done));
    if (step.result) {
      opts.onProgress?.(step.tries);
      return step.result;
    }
    done = step.tries;
    opts.onProgress?.(done);
    await new Promise<void>((r) => setTimeout(r, 0));
    if (opts.signal?.aborted) throw abortError();
  }
  throw exhausted();
}

/** 32 random bytes for a salt (no suffix requirement: x/token MsgCreateToken, collections). */
export function randomSalt(): Uint8Array {
  return randomBytes(SALT_LENGTH);
}
