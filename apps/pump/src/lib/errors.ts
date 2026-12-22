/**
 * One humanizer for everything a Pump action can throw: chain tx errors (02 §10 via the SDK),
 * curve math refusals (same error names as the chain), wallet, API and validation errors.
 */
import { BRAND } from '@degen/config';
import {
  ApiError,
  HUMANIZED,
  MathError,
  TimeoutError,
  TxError,
  ValidationError,
  WalletError,
} from '@degen/sdk';
import type { Humanized } from '@degen/ui';

const WALLET_TEXT: Record<string, Humanized> = {
  NOT_INSTALLED: {
    title: 'Wallet not found',
    hint: `Install ${BRAND.short} Wallet, Keplr or Leap`,
  },
  NOT_CONNECTED: { title: 'Wallet not connected', hint: 'Connect a wallet first' },
  REJECTED: { title: 'Request rejected', hint: 'Approve it in your wallet to continue' },
  SUPERSEDED: { title: 'Connection replaced', hint: 'Another connection attempt started' },
};

const API_TEXT: Record<string, Humanized> = {
  UNAUTHORIZED: { title: 'Sign in first', hint: 'Sign a message with your wallet (no gas)' },
  RATE_LIMITED: { title: 'Slow down', hint: 'Too many requests, try again in a few seconds' },
  FORBIDDEN: { title: 'Not allowed', hint: '' },
};

function nameTitle(name: string): string {
  return name
    .replace(/^Err/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

/** `{title, hint}` for any error a Pump action can raise. */
export function humanizeError(e: unknown): Humanized {
  if (e instanceof TxError) return { title: e.title, hint: e.hint || null };
  if (e instanceof MathError) {
    const known = HUMANIZED[`launchpad:${e.code}`];
    return known
      ? { title: known.title, hint: known.hint || null }
      : { title: nameTitle(e.code), hint: e.message };
  }
  if (e instanceof WalletError)
    return WALLET_TEXT[e.code] ?? { title: 'Wallet error', hint: e.message };
  if (e instanceof TimeoutError)
    return { title: 'Still pending', hint: 'Check the transaction in Scan' };
  if (e instanceof ApiError) {
    return (
      API_TEXT[e.code] ?? {
        title: e.status >= 500 ? 'Service unavailable' : 'Request failed',
        hint: e.message,
      }
    );
  }
  if (e instanceof ValidationError) {
    return { title: 'Invalid input', hint: e.issues.map((i) => i.message).join('; ') || e.message };
  }
  if (e instanceof DOMException && e.name === 'AbortError')
    return { title: 'Cancelled', hint: null };
  if (e instanceof Error) return { title: 'Something went wrong', hint: e.message };
  return { title: 'Something went wrong', hint: null };
}

/** One line: `Title. Hint` (for inline errors). */
export function errorLine(e: unknown): string {
  const h = humanizeError(e);
  return h.hint ? `${h.title}. ${h.hint}` : h.title;
}
