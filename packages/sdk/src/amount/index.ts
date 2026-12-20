/**
 * Amounts (02 §1.1–§1.2): base units are integer strings / BigInt, display values decimal
 * strings. `Number` never touches money.
 */
import { AmountError } from '../errors.ts';
import { fromScaled } from './decimal.ts';

export * from './decimal.ts';
export * from './format.ts';

const INT_RE = /^\d+$/;
const DISPLAY_RE = /^(\d*)(?:\.(\d*))?$/;

function checkDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
    throw new AmountError(
      'INVALID_DECIMALS',
      `decimals must be an integer in 0..30, got ${decimals}`,
    );
  }
}

/**
 * Display amount → base units: toBase("1.5", 6) = "1500000". Strict: no sign, exponent or
 * grouping, and at most `decimals` fraction digits unless `truncate` is set (then extra digits are
 * dropped, rounding toward zero). Throws AmountError.
 */
export function toBase(
  display: string,
  decimals: number,
  opts: { truncate?: boolean } = {},
): string {
  checkDecimals(decimals);
  const s = display.trim();
  const m = DISPLAY_RE.exec(s);
  if (!m || s === '' || s === '.')
    throw new AmountError('INVALID_AMOUNT', `"${display}" is not an amount`);
  const int = m[1] ?? '';
  let frac = m[2] ?? '';
  if (frac.length > decimals) {
    if (!opts.truncate) {
      throw new AmountError(
        'TOO_PRECISE',
        `"${display}" has more than ${decimals} fraction digits`,
      );
    }
    frac = frac.slice(0, decimals);
  }
  return BigInt((int || '0') + frac.padEnd(decimals, '0')).toString();
}

/** Base units → exact display decimal: fromBase("1500000", 6) = "1.5". Throws on non-integers. */
export function fromBase(amount: string | bigint, decimals: number): string {
  checkDecimals(decimals);
  return fromScaled(toBigInt(amount), decimals);
}

/** A non-negative integer amount (string, bigint or safe integer number) → bigint. Throws AmountError. */
export function toBigInt(amount: string | bigint | number): bigint {
  if (typeof amount === 'bigint') {
    if (amount < 0n) throw new AmountError('NEGATIVE_AMOUNT', 'amount must not be negative');
    return amount;
  }
  if (typeof amount === 'number') {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new AmountError('INVALID_AMOUNT', `${amount} is not a non-negative safe integer`);
    }
    return BigInt(amount);
  }
  const s = amount.trim();
  if (!INT_RE.test(s))
    throw new AmountError('INVALID_AMOUNT', `"${amount}" is not an integer amount`);
  return BigInt(s);
}

/** True for an integer string in base units (02 §1.1), optionally > 0. */
export function isAmount(value: unknown, opts: { positive?: boolean } = {}): value is string {
  if (typeof value !== 'string' || !INT_RE.test(value)) return false;
  return !opts.positive || BigInt(value) > 0n;
}

/** Sum of amounts as a string. */
export function sumAmounts(...amounts: Array<string | bigint>): string {
  return amounts.reduce<bigint>((acc, a) => acc + toBigInt(a), 0n).toString();
}

/** Applies a slippage tolerance: the least acceptable output, floor(x * (1e4 - bps) / 1e4). */
export function minWithSlippage(amount: string | bigint, slippageBps: number): string {
  checkBps(slippageBps);
  return ((toBigInt(amount) * BigInt(10_000 - slippageBps)) / 10_000n).toString();
}

/** Applies a slippage tolerance: the most acceptable input, ceil(x * (1e4 + bps) / 1e4). */
export function maxWithSlippage(amount: string | bigint, slippageBps: number): string {
  checkBps(slippageBps);
  const p = toBigInt(amount) * BigInt(10_000 + slippageBps);
  return ((p + 9_999n) / 10_000n).toString();
}

export function checkBps(bps: number): void {
  if (!Number.isInteger(bps) || bps < 0 || bps >= 10_000) {
    throw new AmountError(
      'INVALID_SLIPPAGE',
      `slippage must be an integer in 0..9999 bps, got ${bps}`,
    );
  }
}
