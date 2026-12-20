/**
 * Trade presets (P13 §3): buy presets are DEGEN amounts (4 on screen, editable), sell presets are
 * percents of the balance. Amounts go to base units with `toBase` (BigInt), never through float.
 */
import { DENOM } from '@degen/config';
import { toBase } from '@degen/sdk/amount';

export const BUY_PRESET_COUNT = 4;
export const DEFAULT_BUY_PRESETS = ['10', '50', '100', '500'] as const;
export const DEFAULT_SELL_PRESETS = ['25', '50', '100'] as const;
/** Default slippage (02 §3 defaults): 10 % on the bonding curve, 3 % in a pool. */
export const DEFAULT_SLIPPAGE_CURVE_BPS = 1000;
export const DEFAULT_SLIPPAGE_POOL_BPS = 300;
export const MAX_SLIPPAGE_BPS = 5000;

const BUY_RE = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/;
const PCT_RE = /^(?:[1-9]\d?|100)(?:\.\d{1,2})?$/;

export function isBuyPreset(v: string): boolean {
  return BUY_RE.test(v) && BigInt(toBase(v, DENOM.exponent)) > 0n;
}

export function isSellPreset(v: string): boolean {
  if (!PCT_RE.test(v)) return false;
  const bps = pctToBps(v);
  return bps > 0 && bps <= 10_000;
}

/** "12.5" % → 1250 bps (integer math on the string). */
export function pctToBps(pct: string): number {
  const [int = '0', frac = ''] = pct.split('.');
  return Number(int) * 100 + Number(frac.padEnd(2, '0').slice(0, 2) || '0');
}

/** Exactly 4 valid buy presets (invalid or missing ones fall back to the defaults). */
export function normalizeBuyPresets(list: readonly string[] | null | undefined): string[] {
  const out: string[] = [];
  for (let i = 0; i < BUY_PRESET_COUNT; i++) {
    const v = list?.[i]?.trim() ?? '';
    out.push(isBuyPreset(v) ? v : (DEFAULT_BUY_PRESETS[i] ?? DEFAULT_BUY_PRESETS[0]));
  }
  return out;
}

export function normalizeSellPresets(list: readonly string[] | null | undefined): string[] {
  const valid = (list ?? []).map((s) => s.trim()).filter(isSellPreset);
  return valid.length ? valid.slice(0, 4) : [...DEFAULT_SELL_PRESETS];
}

export function clampSlippage(bps: unknown, fallback: number): number {
  return typeof bps === 'number' && Number.isInteger(bps) && bps >= 0 && bps <= MAX_SLIPPAGE_BPS
    ? bps
    : fallback;
}

/** Buy preset → udegen. */
export function buyPresetToBase(preset: string): bigint {
  return BigInt(toBase(preset, DENOM.exponent));
}

/** Part of a balance for a sell percent (floor: never more than held; 100 % is the whole balance). */
export function sellAmount(balance: bigint, pctBps: number): bigint {
  if (pctBps >= 10_000) return balance;
  if (pctBps <= 0 || balance <= 0n) return 0n;
  return (balance * BigInt(pctBps)) / 10_000n;
}

/**
 * Splits a buy across wallets (multi-wallet buy): equal parts, the remainder one base unit at a time
 * to the first wallets, so the parts always sum to the total.
 */
export function splitAmount(total: bigint, parts: number): bigint[] {
  if (parts <= 0 || total <= 0n) return [];
  const n = BigInt(parts);
  const base = total / n;
  let rest = total - base * n;
  return Array.from({ length: parts }, () => {
    const extra = rest > 0n ? 1n : 0n;
    rest -= extra;
    return base + extra;
  });
}
