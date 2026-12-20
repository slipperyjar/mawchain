/** zod (mini) primitives shared by the message builders. */
import * as z from 'zod/mini';
import { addressKind } from '../address.ts';
import { fromHex } from '../bytes.ts';
import { ValidationError } from '../errors.ts';
import { isValidName, normalizeName } from '../names.ts';
import { hasUnsafeChars } from '../text.ts';

const UINT32_MAX = 4_294_967_295;
const UINT64_MAX = (1n << 64n) - 1n;
/** Token supplies and amounts stay below 2^128 on chain (x/token MaxSupply). */
const AMOUNT_MAX = (1n << 128n) - 1n;

/** Wallet address: 20-byte maw1… (a TA here is the classic copy-paste mistake). */
export const account = z.string().check(
  z.refine((s) => addressKind(s) === 'account', {
    message: 'Expected a wallet address (maw1…, 20 bytes)',
  }),
);

/** Token Address or Collection Address: 32-byte maw1…. */
export const ta = z.string().check(
  z.refine((s) => addressKind(s) === 'ta', {
    message: 'Expected a token or collection address (32 bytes)',
  }),
);

export const valoper = z.string().check(
  z.refine((s) => addressKind(s) === 'valoper', {
    message: 'Expected a validator operator address',
  }),
);

function intInput(min: bigint, max: bigint, label: string) {
  return z.pipe(
    z.union([
      z.string().check(z.regex(/^\d{1,78}$/, `${label} must be an integer in base units`)),
      z.bigint(),
      z
        .number()
        .check(z.int(), z.refine(Number.isSafeInteger, 'unsafe integer, pass a string or bigint')),
    ]),
    z.pipe(
      z.transform((v: string | bigint | number) => BigInt(v)),
      z.pipe(
        z
          .bigint()
          .check(z.refine((v) => v >= min && v <= max, `${label} must be in [${min}, ${max}]`)),
        z.transform((v: bigint) => v.toString()),
      ),
    ),
  );
}

/** Amount in base units ≥ 0 as a decimal string (cosmos.Int). Never a float. */
export const amount = intInput(0n, AMOUNT_MAX, 'amount');
/** Amount in base units > 0. */
export const positiveAmount = intInput(1n, AMOUNT_MAX, 'amount');
/** uint64 id (pool, listing, offer, proposal) as a decimal string. */
export const uint64 = intInput(0n, UINT64_MAX, 'id');

export const uint32 = z.number().check(
  z.int(),
  z.refine((n) => n >= 0 && n <= UINT32_MAX, 'must be a uint32'),
);

export const bps = z.number().check(
  z.int(),
  z.refine((n) => n >= 0 && n < 10_000, 'must be in [0, 9999] bps'),
);

/** Denoms the chain knows: udegen, t/{TA}, amm/{id}, ibc/{hash}. */
export const denom = z
  .string()
  .check(z.regex(/^[a-zA-Z][a-zA-Z0-9/:._-]{2,127}$/, 'invalid denom'));

export const coin = z.object({ denom, amount: positiveAmount });

function asBytes(v: unknown): Uint8Array | null {
  if (v instanceof Uint8Array) return v;
  if (typeof v !== 'string') return null;
  const h = v.replace(/^0x/, '');
  return /^(?:[0-9a-fA-F]{2})*$/.test(h) ? fromHex(h) : null;
}

/** Bytes (Uint8Array or hex) of one of `lengths`. */
export function bytesOfLength(lengths: readonly number[], what: string) {
  return z.pipe(
    z.custom<Uint8Array | string>((v) => {
      const b = asBytes(v);
      return b !== null && lengths.includes(b.length);
    }, `expected ${what} (Uint8Array or hex)`),
    // validated by the check above
    z.transform((v: Uint8Array | string): Uint8Array => asBytes(v) as Uint8Array),
  );
}

/** 32 bytes as Uint8Array or hex. */
export const bytes32 = z.pipe(
  z.custom<Uint8Array | string>(
    (v) => asBytes(v)?.length === 32,
    'expected 32 bytes (Uint8Array or hex)',
  ),
  // validated by the check above
  z.transform((v: Uint8Array | string): Uint8Array => asBytes(v) as Uint8Array),
);

/** Empty (no allowlist) or a 32-byte merkle root. */
export const optionalRoot = z.pipe(
  z.optional(
    z.custom<Uint8Array | string>((v) => {
      const b = asBytes(v);
      return b !== null && (b.length === 0 || b.length === 32);
    }, 'merkle root must be empty or 32 bytes'),
  ),
  z.transform((v: Uint8Array | string | undefined): Uint8Array =>
    v === undefined ? new Uint8Array() : (asBytes(v) as Uint8Array),
  ),
);

/** Date or unix ms → Timestamp (seconds as a string, ts-proto forceLong=string). */
export const timestamp = z.pipe(
  z.union([z.date(), z.number().check(z.int())]),
  z.transform((v: Date | number) => {
    const ms = typeof v === 'number' ? v : v.getTime();
    if (!Number.isFinite(ms)) throw new ValidationError('invalid date');
    const seconds = Math.floor(ms / 1000);
    return { seconds: String(seconds), nanos: (ms - seconds * 1000) * 1_000_000 };
  }),
);

/** Single-line user text without control, bidi or zero-width characters. */
export function label(max: number, min = 0) {
  return z.string().check(
    z.refine(
      (s) => [...s].length >= min && [...s].length <= max,
      `must be ${min}–${max} characters`,
    ),
    z.refine((s) => !hasUnsafeChars(s) && !/[\n\r\t]/.test(s), 'contains forbidden characters'),
    z.refine((s) => s.trim() === s, 'leading or trailing space'),
  );
}

/** Multi-line user text (descriptions). */
export function text(max: number) {
  return z.string().check(
    z.refine((s) => [...s].length <= max, `must be at most ${max} characters`),
    z.refine((s) => !hasUnsafeChars(s.replace(/\n/g, '')), 'contains forbidden characters'),
  );
}

/** Optional URL with the chain's checks (x/token validateURL): ASCII, scheme, host, no userinfo. */
export function url(
  max: number,
  schemes: readonly string[] = ['https'],
  hosts?: readonly string[],
) {
  return z.string().check(
    z.refine(
      (s) => {
        if (s === '') return true;
        if (s.length > max || [...s].some((c) => c <= ' ' || c > '~')) return false;
        try {
          const u = new URL(s);
          if (!schemes.includes(u.protocol.slice(0, -1)) || !u.hostname || u.username || u.password)
            return false;
          return !hosts || hosts.includes(u.hostname.toLowerCase());
        } catch {
          return false;
        }
      },
      `must be a ${schemes.join('/')} URL${hosts ? ` on ${hosts[0]}` : ''} up to ${max} characters`,
    ),
  );
}

export const symbol = z
  .string()
  .check(z.regex(/^[A-Z0-9]{1,10}$/, 'symbol must match ^[A-Z0-9]{1,10}$'));

export const sha256Hex = z
  .string()
  .check(z.regex(/^([0-9a-f]{64})?$/, 'image sha256 must be 64 lowercase hex characters'));

/** Name without TLD; "Anon.degen" is accepted and normalized. */
export const name = z.pipe(
  z.string(),
  z.pipe(
    z.transform((s: string) => normalizeName(s) ?? s),
    z
      .string()
      .check(z.refine(isValidName, 'name must be 3–20 characters of a-z, 0-9 and inner hyphens')),
  ),
);

/** Decimal NFT id. */
export const nftId = z
  .string()
  .check(z.regex(/^[1-9]\d{0,19}$/, 'NFT id must be a positive decimal number'));

/** Parses input with a schema, throwing a ValidationError that lists every issue. */
export function parse<S extends z.ZodMiniType>(
  schema: S,
  input: unknown,
  what: string,
): z.output<S> {
  const r = z.safeParse(schema, input);
  if (r.success) return r.data;
  const issues = r.error.issues.map((i) => ({
    path: i.path.map(String).join('.'),
    message: i.message,
  }));
  const first = issues[0];
  throw new ValidationError(
    `${what}: ${first ? `${first.path ? `${first.path}: ` : ''}${first.message}` : 'invalid input'}`,
    issues,
  );
}

export { z };
