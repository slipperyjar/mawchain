/**
 * Number, amount, time and address formatting (03 §6).
 *
 * Pure functions over strings/BigInt. `formatPrice()` is specified as an SDK function (03 §6); until
 * P05 lands it lives here and P05 re-exports or takes it over unchanged (see DECISIONS.md, P07).
 * All rounding is toward zero: the UI never shows more than the real value.
 */
import { BECH32 } from '@degen/config';
import {
  baseToDec,
  groupInt,
  isZeroDec,
  parseDec,
  safeBigInt,
  truncFrac,
  type DecParts,
} from './decimal';

/** Typographic minus (03 §6). */
export const MINUS = '−';
const SUBSCRIPT = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];

export function toSubscript(n: number): string {
  return String(n)
    .split('')
    .map((d) => SUBSCRIPT[Number(d)] ?? d)
    .join('');
}

// ---------------------------------------------------------------------------------------------
// Prices

export interface PriceParts {
  sign: '' | typeof MINUS;
  /** grouped integer part */
  int: string;
  /** zeros after the decimal point folded into a subscript, or null when shown in full */
  zeros: number | null;
  /** fraction digits shown after the point (after the subscript when `zeros` is set) */
  frac: string;
}

/** Leading zeros after the point from which they collapse into a subscript: 0.0₄1234. */
export const SUBSCRIPT_FROM_ZEROS = 4;
const PRICE_SIG_DIGITS = 4;

/**
 * Splits a price into display parts:
 * - `≥ 1000` → 2 fraction digits (`12,345.67`);
 * - `1…1000` → up to 4 fraction digits, at least 2 (`1.50`, `12.3456`);
 * - `< 1` → 4 significant digits; 4+ leading zeros collapse into a subscript (`0.0₅4231`).
 */
export function formatPriceParts(value: string | number): PriceParts {
  const p = parseDec(value);
  if (!p || isZeroDec(p)) return { sign: '', int: '0', zeros: null, frac: '' };
  const sign = p.neg ? MINUS : '';
  if (p.int !== '0') {
    const digits = p.int.length >= 4 ? 2 : 4;
    return { sign, int: groupInt(p.int), zeros: null, frac: truncFrac(p.frac, digits, 2) };
  }
  const z = p.frac.length - p.frac.replace(/^0+/, '').length;
  const sig = p.frac.slice(z, z + PRICE_SIG_DIGITS).replace(/0+$/, '') || '0';
  if (z >= SUBSCRIPT_FROM_ZEROS) return { sign, int: '0', zeros: z, frac: sig };
  return { sign, int: '0', zeros: null, frac: '0'.repeat(z) + sig };
}

/** Price as a single string with Unicode subscript zeros: `0.0₅4231` (03 §6). */
export function formatPrice(value: string | number): string {
  const { sign, int, zeros, frac } = formatPriceParts(value);
  if (zeros !== null) return `${sign}${int}.0${toSubscript(zeros)}${frac}`;
  return `${sign}${int}${frac ? `.${frac}` : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Compact numbers

const UNITS = ['', 'K', 'M', 'B', 'T'] as const;

/** `1.24K`, `3.4M`, `1.02B` — three significant digits, truncated (03 §6). */
export function formatCompact(value: string | number | bigint): string {
  const p = parseDec(value);
  if (!p || isZeroDec(p)) return '0';
  const sign = p.neg ? MINUS : '';
  if (p.int.length <= 3) {
    if (p.int === '0' && truncFrac(p.frac, 2) === '') return `${sign}<0.01`;
    const frac = truncFrac(p.frac, 2);
    return `${sign}${p.int}${frac ? `.${frac}` : ''}`;
  }
  const unit = Math.min(Math.floor((p.int.length - 1) / 3), UNITS.length - 1);
  const shift = unit * 3;
  const head = p.int.slice(0, p.int.length - shift);
  const rest = p.int.slice(p.int.length - shift);
  const frac = truncFrac(rest, Math.max(0, 3 - head.length));
  return `${sign}${groupInt(head)}${frac ? `.${frac}` : ''}${UNITS[unit]}`;
}

/** Full grouped value for tooltips: 1,234,567.89 (up to `maxFrac` digits). */
export function formatFull(value: string | number | bigint, maxFrac = 6): string {
  const p = parseDec(value);
  if (!p) return '0';
  const frac = truncFrac(p.frac, maxFrac);
  return `${p.neg ? MINUS : ''}${groupInt(p.int)}${frac ? `.${frac}` : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Percent change

export type Direction = 'up' | 'down' | 'flat';

function absDec(p: DecParts): string {
  return `${p.int}${p.frac ? `.${p.frac}` : ''}`;
}

/** `+12.4%` / `−3.1%` with direction for colour (03 §6). Input is a signed percent Dec. */
export function formatChange(value: string | number): { text: string; dir: Direction } {
  const p = parseDec(value);
  if (!p) return { text: '0.0%', dir: 'flat' };
  const body =
    p.int.length > 4 ? formatCompact(absDec(p)) : `${groupInt(p.int)}.${truncFrac(p.frac, 1, 1)}`;
  const shownZero = /^[0.,]*$/.test(body.replace(/[KMBT]$/, ''));
  if (shownZero) return { text: '0.0%', dir: 'flat' };
  return p.neg ? { text: `${MINUS}${body}%`, dir: 'down' } : { text: `+${body}%`, dir: 'up' };
}

/** Basis points → percent text, truncated: 6425 → "64%" (or "64.25%" with 2 digits). */
export function formatBps(bps: number, fractionDigits = 0): string {
  const v = Math.max(0, Math.trunc(bps));
  const int = Math.floor(v / 100);
  if (fractionDigits <= 0) return `${int}%`;
  const frac = String(v % 100)
    .padStart(2, '0')
    .slice(0, Math.min(2, fractionDigits));
  return `${int}.${frac}%`;
}

/** Percent Dec ("12.345") → "12.3%" (no sign, truncated). */
export function formatPct(value: string | number, fractionDigits = 1): string {
  const p = parseDec(value);
  if (!p) return '0%';
  const frac = truncFrac(p.frac, fractionDigits, fractionDigits);
  return `${p.neg ? MINUS : ''}${groupInt(p.int)}${frac ? `.${frac}` : ''}%`;
}

// ---------------------------------------------------------------------------------------------
// Amounts (base units → display)

export interface AmountFormat {
  /** max fraction digits; default 2 for ≥1000, 4 for ≥1, 6 below 1 (never more than `decimals`) */
  maxFrac?: number;
  /** pad the fraction to at least this many digits */
  minFrac?: number;
  /** compact K/M/B above 1000 */
  compact?: boolean;
}

/** Base units → display amount by decimals, truncated: ("1500000", 6) → "1.5" (02 §1.1). */
export function formatAmount(amount: string | bigint, decimals: number, f: AmountFormat = {}) {
  const raw = typeof amount === 'bigint' ? amount : safeBigInt(amount);
  const dec = baseToDec(raw, decimals);
  const p = parseDec(dec);
  if (!p || isZeroDec(p)) return f.minFrac ? `0.${'0'.repeat(f.minFrac)}` : '0';
  const sign = p.neg ? MINUS : '';
  if (f.compact && p.int.length > 3) return formatCompact(dec);
  const auto = p.int.length >= 4 ? 2 : p.int !== '0' ? 4 : 6;
  const maxFrac = Math.min(decimals, f.maxFrac ?? auto);
  const frac = truncFrac(p.frac, maxFrac, f.minFrac ?? 0);
  if (p.int === '0' && /^0*$/.test(frac)) {
    // Dust: non-zero but below the shown precision.
    return `${sign}<0.${'0'.repeat(Math.max(0, maxFrac - 1))}1`;
  }
  return `${sign}${groupInt(p.int)}${frac ? `.${frac}` : ''}`;
}

/** Base units → exact plain input string (no grouping), e.g. for MAX: ("1234500", 6) → "1.2345". */
export function amountToInput(amount: string | bigint, decimals: number): string {
  const raw = typeof amount === 'bigint' ? amount : safeBigInt(amount);
  return baseToDec(raw < 0n ? 0n : raw, decimals);
}

/**
 * User input → base units. Accepts "1", "1.", ".5", "1.25"; rejects more fraction digits than
 * `decimals`, signs, exponents and separators. Empty → null.
 */
export function parseAmountInput(input: string, decimals: number): bigint | null {
  const s = input.trim();
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return null;
  const [int = '', frac = ''] = s.split('.');
  if (frac.length > decimals) return null;
  return BigInt((int || '0') + frac.padEnd(decimals, '0'));
}

/** Normalises what the user types into an amount field: comma → dot, strips junk. */
export function sanitizeAmountTyping(input: string, decimals: number): string {
  let s = input.replace(/,/g, '.').replace(/[^\d.]/g, '');
  const dot = s.indexOf('.');
  if (dot !== -1) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, '');
  if (dot !== -1 && decimals >= 0) {
    const [i = '', f = ''] = s.split('.');
    s = decimals === 0 ? i : `${i}.${f.slice(0, decimals)}`;
  }
  return s.replace(/^0+(?=\d)/, '');
}

// ---------------------------------------------------------------------------------------------
// Time

/** Relative time for tables: `12s`, `4m`, `3h`, `2d`, then `5w`, `3mo`, `1y` (03 §6). */
export function formatTimeAgo(ts: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 14) return `${d}d`;
  if (d < 60) return `${Math.floor(d / 7)}w`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  return `${Math.floor(d / 365)}y`;
}

const ABS_FMT = new Intl.DateTimeFormat('en-GB', {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  timeZoneName: 'short',
});

/** Absolute time for tooltips (local time zone). */
export function formatAbsoluteTime(ts: number): string {
  return ABS_FMT.format(new Date(ts));
}

/** How often a relative label needs refreshing, ms. */
export function timeAgoRefreshMs(ts: number, now: number = Date.now()): number {
  const age = now - ts;
  if (age < 60_000) return 1_000;
  if (age < 3_600_000) return 15_000;
  return 60_000;
}

// ---------------------------------------------------------------------------------------------
// Addresses and hashes

/** `maw1qx8k…k9p4`: prefix + `1` + 4 chars + `…` + last 4 (03 §6). Non-bech32 → 6…4. */
export function shortAddress(address: string, prefix: string = BECH32.prefix): string {
  const hrp = `${prefix}1`;
  if (address.startsWith(hrp) && address.length > hrp.length + 9) {
    return `${hrp}${address.slice(hrp.length, hrp.length + 4)}…${address.slice(-4)}`;
  }
  return shortHash(address);
}

/** `A1B2C3…F9E8` for tx hashes and other long ids. */
export function shortHash(hash: string, head = 6, tail = 4): string {
  if (hash.length <= head + tail + 1) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

/** Block height with grouping: 1234567 → 1,234,567. */
export function formatHeight(height: number): string {
  return groupInt(String(Math.max(0, Math.trunc(height))));
}

/** Integer counts (holders, trades): 12345 → 12,345; ≥ 1M → compact. */
export function formatCount(n: number): string {
  const v = Math.trunc(n);
  if (Math.abs(v) >= 1_000_000) return formatCompact(String(v));
  return (v < 0 ? MINUS : '') + groupInt(String(Math.abs(v)));
}
