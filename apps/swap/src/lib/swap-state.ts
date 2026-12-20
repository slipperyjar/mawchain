/**
 * The Swap button state machine (P10 §3, §6). One pure function decides what the call to action
 * says and does, so every state is unit-tested without rendering: not connected, no token, no
 * amount, no balance, no fee reserve, quoting, no route, high impact, stale quote, sending.
 */
import { DENOM } from '@degen/config';
import { IMPACT_CONFIRM_BPS } from './impact.ts';

/** Native coin kept aside for gas when MAX is used or it is sold: 0.05 of it (P07 TradePanel default). */
export const FEE_RESERVE = 50_000n;

export type QuoteErrorCode =
  'NO_ROUTE' | 'INSUFFICIENT_LIQUIDITY' | 'AMOUNT_TOO_SMALL' | 'ON_CURVE' | 'SAME_DENOM' | 'FAILED';

export type QuotePhase =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'error'; code: QuoteErrorCode; message: string }
  | { phase: 'ready'; amountIn: bigint; maxIn: bigint; priceImpactBps: number };

export type TxPhase = 'idle' | 'checking' | 'signing' | 'broadcasting' | 'pending';

export interface SwapButtonInput {
  connected: boolean;
  connecting: boolean;
  denomIn: string | null;
  denomOut: string | null;
  symbolIn: string;
  side: 'exactIn' | 'exactOut';
  /** the typed amount in base units of its side (exactIn: input, exactOut: output) */
  amount: bigint | null;
  /** wallet balance of denomIn; null while unknown */
  balanceIn: bigint | null;
  /** wallet DEGEN balance; null while unknown */
  balanceNative: bigint | null;
  quote: QuotePhase;
  impactConfirmed: boolean;
  /** the pre-sign re-check found the price moved past the slippage tolerance */
  stale: boolean;
  tx: TxPhase;
}

export type SwapButtonKind =
  | 'connect'
  | 'connecting'
  | 'select'
  | 'enter'
  | 'no-balance'
  | 'no-fees'
  | 'quoting'
  | 'no-route'
  | 'retry'
  | 'confirm-impact'
  | 'review'
  | 'swap'
  | 'busy';

export interface SwapButtonState {
  kind: SwapButtonKind;
  label: string;
  disabled: boolean;
  /** chem CTA for actions, secondary for recoveries, neutral when disabled */
  variant: 'primary' | 'secondary';
}

export const BUSY_LABEL: Record<Exclude<TxPhase, 'idle'>, string> = {
  checking: 'Checking reserves…',
  signing: 'Confirm in wallet…',
  broadcasting: 'Broadcasting…',
  pending: 'Waiting for block…',
};

const ROUTE_LABEL: Partial<Record<QuoteErrorCode, string>> = {
  NO_ROUTE: 'No route for this pair',
  INSUFFICIENT_LIQUIDITY: 'Not enough liquidity',
  AMOUNT_TOO_SMALL: 'Amount too small',
  ON_CURVE: `Trade it against ${DENOM.display}`,
  SAME_DENOM: 'Pick two different tokens',
};

const state = (
  kind: SwapButtonKind,
  label: string,
  disabled: boolean,
  variant: SwapButtonState['variant'] = 'primary',
): SwapButtonState => ({ kind, label, disabled, variant });

/**
 * The typed amount cut to the decimals of the token it now belongs to. A flip, a new token or a
 * deep link can leave more fraction digits than the token has: the field would show a number the
 * form cannot parse ("Enter amount" next to "0.1234567"). Truncates toward zero; returns the
 * input itself when it already fits.
 */
export function fitAmount(typed: string, decimals: number): string {
  const dot = typed.indexOf('.');
  if (dot === -1 || typed.length - dot - 1 <= decimals) return typed;
  return decimals === 0 ? typed.slice(0, dot) : typed.slice(0, dot + 1 + decimals);
}

/** What the input side needs: exact-in is the typed amount, exact-out the quote's max in. */
export function requiredIn(
  input: Pick<SwapButtonInput, 'side' | 'amount' | 'quote'>,
): bigint | null {
  if (input.side === 'exactIn') return input.amount;
  return input.quote.phase === 'ready' ? input.quote.maxIn : null;
}

export function swapButtonState(i: SwapButtonInput): SwapButtonState {
  if (i.tx !== 'idle') return state('busy', BUSY_LABEL[i.tx], true);
  // Quotes work without a wallet; the button asks for one first so the next step is obvious.
  if (i.connecting) return state('connecting', 'Connecting…', true);
  if (!i.connected) return state('connect', 'Connect wallet', false);
  if (!i.denomIn || !i.denomOut) return state('select', 'Select a token', true);
  if (i.amount === null || i.amount <= 0n) return state('enter', 'Enter amount', true);

  const need = requiredIn(i);
  if (need !== null && i.balanceIn !== null && need > i.balanceIn)
    return state('no-balance', `Not enough ${i.symbolIn}`, true);

  if (i.quote.phase === 'idle' || i.quote.phase === 'loading')
    return state('quoting', 'Fetching quote…', true);
  if (i.quote.phase === 'error') {
    const label = ROUTE_LABEL[i.quote.code];
    return label
      ? state('no-route', label, true)
      : state('retry', 'Retry quote', false, 'secondary');
  }

  // Gas is paid in DEGEN: selling DEGEN must leave the reserve, any trade needs at least the reserve.
  if (i.balanceNative !== null) {
    const nativeOut = i.denomIn === DENOM.base ? i.quote.maxIn : 0n;
    if (i.balanceNative < nativeOut + FEE_RESERVE)
      return state('no-fees', `Not enough ${DENOM.display} for fees`, true);
  }

  if (i.quote.priceImpactBps > IMPACT_CONFIRM_BPS && !i.impactConfirmed)
    return state('confirm-impact', 'Confirm price impact', true);
  if (i.stale) return state('review', 'Price updated — review', false, 'secondary');
  return state('swap', 'Swap', false);
}
