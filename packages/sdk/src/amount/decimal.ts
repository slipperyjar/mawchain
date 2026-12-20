/**
 * Exact decimal helpers over strings and BigInt (00 §9.5: no float for money).
 *
 * A `Dec` (02 §1.2) is a decimal string without exponent, up to 18 fraction digits. An `Amount`
 * (02 §1.1) is an integer string in base units. Display formatting rounds toward zero, so the UI
 * never shows more than the real value. Same semantics as the P07 helpers in @degen/ui.
 */

export interface DecParts {
  neg: boolean;
  /** integer digits without leading zeros ("0" for zero) */
  int: string;
  /** fraction digits without trailing zeros ("" when integral) */
  frac: string;
}

/** Precision of `Dec` values (02 §1.2). */
export const DEC_PRECISION = 18;

const DEC_RE = /^([+-])?(\d*)(?:\.(\d*))?$/;

/** Parses a decimal string. Returns null for anything that is not a plain decimal. */
export function parseDec(value: string | number | bigint): DecParts | null {
  if (typeof value === 'bigint') {
    const neg = value < 0n;
    return { neg, int: (neg ? -value : value).toString(), frac: '' };
  }
  if (typeof value === 'number') {
    // Numbers only reach here from display-only paths (chart axes, CSS widths).
    if (!Number.isFinite(value)) return null;
    return parseDec(numberToPlain(value));
  }
  const m = DEC_RE.exec(value.trim());
  if (!m) return null;
  const intRaw = m[2] ?? '';
  const fracRaw = m[3] ?? '';
  if (intRaw === '' && fracRaw === '') return null;
  const int = intRaw.replace(/^0+(?=\d)/, '') || '0';
  const frac = fracRaw.replace(/0+$/, '');
  const isZero = /^0*$/.test(int) && frac === '';
  return { neg: m[1] === '-' && !isZero, int: int === '' ? '0' : int, frac };
}

/** Plain (non-exponent) string for a JS number; display-only. */
export function numberToPlain(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const s = String(n);
  if (!/e/i.test(s)) return s;
  const [mant = '0', expStr = '0'] = s.toLowerCase().split('e');
  const exp = Number.parseInt(expStr, 10);
  const neg = mant.startsWith('-');
  const [i = '0', f = ''] = mant.replace('-', '').split('.');
  const digits = i + f;
  const point = i.length + exp;
  let out: string;
  if (point <= 0) out = `0.${'0'.repeat(-point)}${digits}`;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return (neg ? '-' : '') + out;
}

export function isZeroDec(p: DecParts): boolean {
  return p.int === '0' && p.frac === '';
}

/** Sign of a decimal: -1, 0 or 1. Invalid input → 0. */
export function signOf(value: string | number): -1 | 0 | 1 {
  const p = parseDec(value);
  if (!p || isZeroDec(p)) return 0;
  return p.neg ? -1 : 1;
}

/** Groups an integer digit string with commas: 1234567 → 1,234,567. */
export function groupInt(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Truncates (toward zero) to `digits` fraction digits and drops trailing zeros down to `minDigits`. */
export function truncFrac(frac: string, digits: number, minDigits = 0): string {
  const cut = frac.slice(0, Math.max(0, digits)).replace(/0+$/, '');
  return cut.length >= minDigits ? cut : cut.padEnd(minDigits, '0');
}

/** Compares two decimals: -1 | 0 | 1. Invalid values sort as zero. */
export function compareDec(a: string, b: string): -1 | 0 | 1 {
  const x = toScaled(a, DEC_PRECISION);
  const y = toScaled(b, DEC_PRECISION);
  return x === y ? 0 : x < y ? -1 : 1;
}

/** Decimal → BigInt scaled by 10^scale, truncated toward zero. Invalid → 0n. */
export function toScaled(value: string, scale: number): bigint {
  const p = parseDec(value);
  if (!p) return 0n;
  const frac = p.frac.slice(0, scale).padEnd(scale, '0');
  const n = BigInt(p.int + frac);
  return p.neg ? -n : n;
}

/** BigInt scaled by 10^scale → decimal string (trailing zeros dropped). */
export function fromScaled(n: bigint, scale: number): string {
  const neg = n < 0n;
  const abs = (neg ? -n : n).toString().padStart(scale + 1, '0');
  const int = abs.slice(0, abs.length - scale);
  const frac = abs.slice(abs.length - scale).replace(/0+$/, '');
  return `${neg ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}

/** Decimal × decimal, exact up to 18 fraction digits (truncated). */
export function mulDec(a: string, b: string): string {
  const s = DEC_PRECISION;
  return fromScaled((toScaled(a, s) * toScaled(b, s)) / 10n ** BigInt(s), s);
}

/** num / den as a Dec with 18 fraction digits, truncated toward zero. den must not be 0. */
export function ratioToDec(num: bigint, den: bigint, precision = DEC_PRECISION): string {
  if (den === 0n) throw new RangeError('ratioToDec: division by zero');
  const neg = num < 0n !== den < 0n && num !== 0n;
  const a = num < 0n ? -num : num;
  const b = den < 0n ? -den : den;
  const scaled = (a * 10n ** BigInt(precision)) / b;
  return fromScaled(neg ? -scaled : scaled, precision);
}

/** Base units (integer string) → exact display decimal string. */
export function baseToDec(amount: string | bigint, decimals: number): string {
  const n = typeof amount === 'bigint' ? amount : safeBigInt(amount);
  return fromScaled(n, decimals);
}

/** Parses an integer string to BigInt; anything else → 0n. */
export function safeBigInt(value: string): bigint {
  return /^-?\d+$/.test(value.trim()) ? BigInt(value.trim()) : 0n;
}

/** Display-only conversion for charts and CSS sizes. Never use the result in money math. */
export function decToNumber(value: string): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
