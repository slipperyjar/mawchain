/**
 * Errors → UI texts. Chain errors use the SDK humanizer (02 §10, via `TxError`); router, wallet
 * and API errors carry readable messages already. Raw text is cleaned before display.
 */
import { ApiError, MathError, RouteError, TxError, WalletError, cleanRawLog } from '@degen/sdk';
import type { QuoteErrorCode } from './swap-state.ts';

export interface UiError {
  title: string;
  hint: string;
}

/** What browsers throw when a request never reaches the server (offline, DNS, CORS, a node down). */
const NETWORK_RE = /failed to fetch|networkerror|load failed|network request failed/i;
const NETWORK_DOWN: UiError = {
  title: 'Network unreachable',
  hint: 'Check your connection, then retry',
};

export function humanizeError(e: unknown): UiError {
  if (e instanceof TxError) return { title: e.title, hint: e.hint };
  if (e instanceof RouteError || e instanceof WalletError || e instanceof MathError)
    return { title: cleanRawLog(e.message), hint: '' };
  if (e instanceof ApiError) return { title: 'Indexer unavailable', hint: cleanRawLog(e.message) };
  const msg = e instanceof Error ? e.message : String(e);
  if (/reject|denied|cancel/i.test(msg)) return { title: 'Request rejected', hint: '' };
  if (NETWORK_RE.test(msg)) return NETWORK_DOWN;
  return { title: 'Something went wrong', hint: cleanRawLog(msg) };
}

/** Error name of a failed tx (`ErrCurveComplete`, `ErrSlippage`…), or null. */
export function txErrorName(e: unknown): string | null {
  return e instanceof TxError ? e.errorName : null;
}

const ROUTE_CODES: Record<string, QuoteErrorCode> = {
  NO_ROUTE: 'NO_ROUTE',
  INSUFFICIENT_LIQUIDITY: 'INSUFFICIENT_LIQUIDITY',
  AMOUNT_TOO_SMALL: 'AMOUNT_TOO_SMALL',
  ON_CURVE: 'ON_CURVE',
  SAME_DENOM: 'SAME_DENOM',
  ErrZeroOutput: 'AMOUNT_TOO_SMALL',
  ErrInsufficientLiquidity: 'INSUFFICIENT_LIQUIDITY',
};

/** Router/math failure → the button state's error code. */
export function quoteErrorCode(e: unknown): QuoteErrorCode {
  if (e instanceof RouteError || e instanceof MathError) return ROUTE_CODES[e.code] ?? 'FAILED';
  return 'FAILED';
}
