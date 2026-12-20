/** DEGEN amounts for display and input (integer base units underneath, 00 §9.5). */
import { DENOM } from '@degen/config';
import { formatAmount, parseAmountInput, type AmountFormat } from '@degen/ui';

/** Base units → `12.5` (truncated, never rounded up). */
export const fmtDegen = (amount: string | bigint, f?: AmountFormat): string =>
  formatAmount(amount, DENOM.exponent, f);

/** Typed display amount → base units, or null when it is not a valid amount. */
export const parseDegen = (input: string): bigint | null => parseAmountInput(input, DENOM.exponent);

/** Display DEGEN of a price range bound (URL `min`/`max`). */
export const rangeBound = (v: string | undefined): bigint | null =>
  v === undefined ? null : parseDegen(v);
