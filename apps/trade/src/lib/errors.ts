/**
 * One humanizer for everything a terminal action can throw: chain tx errors (02 §10 through the
 * SDK), router and math refusals, vault errors, wallet, API and validation errors.
 */
import { DENOM } from '@degen/config';
import {
  ApiError,
  CryptoError,
  DegenError,
  HUMANIZED,
  MathError,
  RouteError,
  TimeoutError,
  TxError,
  ValidationError,
  WalletError,
} from '@degen/sdk';
import type { Humanized } from '@degen/ui';
import { VaultError } from '../vault/vault';

const WALLET_TEXT: Record<string, Humanized> = {
  NOT_INSTALLED: { title: 'Wallet not found', hint: 'Install Degen Wallet, Keplr or Leap' },
  NOT_CONNECTED: { title: 'Wallet not connected', hint: 'Connect your main wallet first' },
  REJECTED: { title: 'Request rejected', hint: 'Approve it in your wallet to continue' },
  SUPERSEDED: { title: 'Connection replaced', hint: 'Another connection attempt started' },
};

const API_TEXT: Record<string, Humanized> = {
  UNAUTHORIZED: { title: 'Sign in first', hint: 'Sign a message with your main wallet (no gas)' },
  RATE_LIMITED: { title: 'Slow down', hint: 'Too many requests, try again in a few seconds' },
  FORBIDDEN: { title: 'Not allowed', hint: null },
};

const VAULT_TEXT: Record<VaultError['code'], string> = {
  WRONG_PASSWORD: 'Wrong password',
  WEAK_PASSWORD: 'Password too short',
  FULL: 'Wallet limit reached',
  BAD_KEY: 'Invalid private key',
  DUPLICATE: 'Wallet already added',
  NOT_FOUND: 'Wallet not found',
  EMPTY: 'No trading wallet yet',
};

const ROUTE_TEXT: Record<string, Humanized> = {
  ON_CURVE: { title: 'Coin is on its curve', hint: `Trade it against ${DENOM.display}` },
  NO_ROUTE: { title: 'No pool for this coin', hint: 'Nobody added liquidity yet' },
  AMOUNT_TOO_SMALL: { title: 'Amount too small', hint: 'Increase the amount' },
  INSUFFICIENT_LIQUIDITY: { title: 'Not enough liquidity', hint: 'Try a smaller amount' },
  ZERO_AMOUNT: { title: 'Enter an amount', hint: null },
};

function nameTitle(name: string): string {
  return name
    .replace(/^Err/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

export function humanizeError(e: unknown): Humanized {
  if (e instanceof TxError) return { title: e.title, hint: e.hint || null };
  if (e instanceof VaultError) return { title: VAULT_TEXT[e.code], hint: e.message };
  if (e instanceof RouteError) return ROUTE_TEXT[e.code] ?? { title: 'No route', hint: e.message };
  if (e instanceof MathError) {
    const known = HUMANIZED[`launchpad:${e.code}`] ?? HUMANIZED[`amm:${e.code}`];
    return known
      ? { title: known.title, hint: known.hint || null }
      : { title: nameTitle(e.code), hint: e.message };
  }
  if (e instanceof CryptoError) return { title: 'Wrong password', hint: e.message };
  if (e instanceof WalletError)
    return WALLET_TEXT[e.code] ?? { title: 'Wallet error', hint: e.message };
  if (e instanceof TimeoutError)
    return { title: 'Still pending', hint: 'Check the transaction in Scan' };
  if (e instanceof ApiError)
    return (
      API_TEXT[e.code] ?? {
        title: e.status >= 500 ? 'Service unavailable' : 'Request failed',
        hint: e.message,
      }
    );
  if (e instanceof ValidationError)
    return { title: 'Invalid input', hint: e.issues.map((i) => i.message).join('; ') || e.message };
  if (e instanceof DegenError && e.code === 'ACCOUNT_NOT_FOUND')
    return {
      title: 'Wallet is empty',
      hint: `Deposit ${DENOM.display} into this trading wallet first`,
    };
  if (e instanceof DOMException && e.name === 'AbortError')
    return { title: 'Cancelled', hint: null };
  if (e instanceof Error) return { title: 'Something went wrong', hint: e.message };
  return { title: 'Something went wrong', hint: null };
}

/** One line: `Title. Hint`. */
export function errorLine(e: unknown): string {
  const h = humanizeError(e);
  return h.hint ? `${h.title}. ${h.hint}` : h.title;
}
