/**
 * Formatting of live module parameters. Integer maths only (BigInt for amounts, integer division
 * for basis points): no float ever touches a value (00 money rules).
 */
import { DENOM } from '@degen/config';
import { fromBase } from '@degen/sdk/amount';

export type LiveModule = 'launchpad' | 'amm' | 'names' | 'nftlaunch' | 'nftmarket';
export type LiveKind = 'degen' | 'tokens' | 'bps' | 'bpsList' | 'number' | 'duration' | 'text';

/** Launchpad tokens always have 6 decimals (01 §8). */
export const LAUNCHPAD_DECIMALS = 6;

export const snakeToCamel = (s: string) =>
  s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** "1234567.5" → "1,234,567.5" */
export function group(decimal: string): string {
  const [int = '0', frac] = decimal.split('.');
  const neg = int.startsWith('-');
  const digits = neg ? int.slice(1) : int;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${frac ? `.${frac}` : ''}`;
}

/** 100 → "1%", 1667 → "16.67%", 250 → "2.5%" */
export function bpsPercent(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const rest = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return `${whole}${rest ? `.${rest}` : ''}%`;
}

interface CoinLike {
  denom: string;
  amount: string;
}
interface DurationLike {
  seconds: string;
  nanos: number;
}

function isCoin(v: unknown): v is CoinLike {
  return typeof v === 'object' && v !== null && 'denom' in v && 'amount' in v;
}
function isDuration(v: unknown): v is DurationLike {
  return typeof v === 'object' && v !== null && 'seconds' in v;
}

export function degen(base: string): string {
  return `${group(fromBase(base, DENOM.exponent))} ${DENOM.display}`;
}

/** Human text of a parameter value, or null when the value has an unexpected shape. */
export function formatLive(kind: LiveKind, value: unknown): string | null {
  switch (kind) {
    case 'degen':
      if (isCoin(value)) {
        return value.denom === DENOM.base
          ? degen(value.amount)
          : `${group(value.amount)} ${value.denom}`;
      }
      return typeof value === 'string' && /^\d+$/.test(value) ? degen(value) : null;
    case 'tokens':
      return typeof value === 'string' && /^\d+$/.test(value)
        ? `${group(fromBase(value, LAUNCHPAD_DECIMALS))} tokens`
        : null;
    case 'bps':
      return typeof value === 'number' && Number.isInteger(value)
        ? `${value} bps (${bpsPercent(value)})`
        : null;
    case 'bpsList':
      return Array.isArray(value) && value.every((x) => Number.isInteger(x))
        ? value.map((x: number) => `${x} bps`).join(', ')
        : null;
    case 'number':
      return typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))
        ? group(String(value))
        : null;
    case 'duration': {
      if (!isDuration(value) || !/^\d+$/.test(value.seconds)) return null;
      const s = BigInt(value.seconds);
      const days = s / 86_400n;
      const hours = (s % 86_400n) / 3_600n;
      return `${days} d${hours ? ` ${hours} h` : ''} (${group(value.seconds)} s)`;
    }
    case 'text':
      return typeof value === 'string' ? (value === '' ? '(off)' : value) : null;
  }
}
