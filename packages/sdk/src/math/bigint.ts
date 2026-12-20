import { MathError } from '../errors.ts';

/** Inputs accepted by the math: integer strings in base units or bigint. */
export type AmountLike = string | bigint;

export const BPS = 10_000n;
/** sdk.Int is 256 bits: a larger result is ErrOverflow, as on chain. */
export const MAX_BITS = 256;
const MAX_INT = (1n << BigInt(MAX_BITS)) - 1n;

export function big(x: AmountLike, name = 'amount'): bigint {
  if (typeof x === 'bigint') return x;
  if (!/^-?\d+$/.test(x))
    throw new MathError('ErrInvalidAmount', `${name} "${x}" is not an integer`);
  return BigInt(x);
}

export function mulDivFloor(a: bigint, b: bigint, c: bigint): bigint {
  return (a * b) / c;
}

export function mulDivCeil(a: bigint, b: bigint, c: bigint): bigint {
  const p = a * b;
  const q = p / c;
  return p % c > 0n ? q + 1n : q;
}

export function ceilDiv(a: bigint, b: bigint): bigint {
  return mulDivCeil(a, 1n, b);
}

/** Fails with ErrOverflow when x does not fit into 256 bits (math.Int). */
export function checked(x: bigint): bigint {
  if (x > MAX_INT || x < -MAX_INT)
    throw new MathError('ErrOverflow', `${x.toString(2).length} bits`);
  return x;
}

/** floor(sqrt(x)) for x ≥ 0 (Newton). */
export function isqrt(x: bigint): bigint {
  if (x <= 0n) return 0n;
  if (x < 4n) return 1n;
  let r = BigInt(Math.floor(Math.sqrt(Number(x))));
  // Newton from a float estimate; converge exactly.
  for (;;) {
    const next = (r + x / r) >> 1n;
    if (next >= r) break;
    r = next;
  }
  while (r * r > x) r -= 1n;
  while ((r + 1n) * (r + 1n) <= x) r += 1n;
  return r;
}
