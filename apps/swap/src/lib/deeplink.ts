/**
 * Deep links of 02 §8: `/?in={denom}&out={denom}&amount={display}`.
 *
 * `in` / `out` take a denom (`udegen`, `t/{TA}`, `ibc/…`), a bare TA or the native ticker.
 * `amount` is a display amount ("12.5"), never base units. Anything malformed is dropped rather
 * than guessed, so a bad link opens an empty form instead of a wrong trade.
 */
import { DENOM } from '@degen/config';
import { parseDenomInput } from './tokens.ts';

export interface SwapSearch {
  in?: string;
  out?: string;
  amount?: string;
}

export interface SwapIntent {
  denomIn: string | null;
  denomOut: string | null;
  /** display amount, digits and one dot only */
  amount: string;
}

const AMOUNT_RE = /^\d{1,30}(\.\d{1,18})?$/;

/** Normalizes a display amount from a link: accepts "1,5" and ".5", rejects signs and exponents. */
export function parseLinkAmount(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  let s = String(raw).trim().replace(',', '.');
  if (s.startsWith('.')) s = `0${s}`;
  return AMOUNT_RE.test(s) ? s : '';
}

/** TanStack Router `validateSearch` for `/`: keeps only the three known keys as strings. */
export function validateSwapSearch(search: Record<string, unknown>): SwapSearch {
  const out: SwapSearch = {};
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
  if (str(search.in)) out.in = str(search.in);
  if (str(search.out)) out.out = str(search.out);
  const amount = parseLinkAmount(search.amount);
  if (amount) out.amount = amount;
  return out;
}

/**
 * The trade a link asks for. With no tokens at all the form opens on DEGEN → (pick a token);
 * the same token on both sides keeps only `in`.
 */
export function intentFromSearch(search: SwapSearch): SwapIntent {
  const denomIn = parseDenomInput(search.in);
  let denomOut = parseDenomInput(search.out);
  if (denomOut && denomOut === denomIn) denomOut = null;
  return {
    denomIn: denomIn ?? (denomOut === DENOM.base ? null : DENOM.base),
    denomOut,
    amount: parseLinkAmount(search.amount),
  };
}

/** Search params that describe the current form (for `navigate({ search, replace: true })`). */
export function searchFromIntent(i: SwapIntent): SwapSearch {
  const out: SwapSearch = {};
  if (i.denomIn) out.in = i.denomIn;
  if (i.denomOut) out.out = i.denomOut;
  if (i.amount) out.amount = i.amount;
  return out;
}
