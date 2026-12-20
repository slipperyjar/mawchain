/**
 * Faucet errors (02 §3.1): HTTP status + `{"error":{"code","reason","message","retryAt"}}`.
 * `code` is a 02 §1.5 code; `reason` says why a claim was refused (null for generic errors).
 */
import type { FaucetDenyReason } from '@degen/types';

export type ErrorCode =
  'BAD_REQUEST' | 'NOT_FOUND' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'RATE_LIMITED' | 'INTERNAL';

export class FaucetHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    readonly reason: FaucetDenyReason | null,
    message: string,
    readonly retryAt: number | null = null,
  ) {
    super(message);
  }

  body() {
    return {
      error: { code: this.code, reason: this.reason, message: this.message, retryAt: this.retryAt },
    };
  }
}

/** HTTP status and code of every refusal reason. */
const BY_REASON: Record<FaucetDenyReason, [number, ErrorCode]> = {
  BAD_ADDRESS: [400, 'BAD_REQUEST'],
  NO_SESSION: [401, 'UNAUTHORIZED'],
  SESSION_MISMATCH: [403, 'FORBIDDEN'],
  X_NOT_LINKED: [403, 'FORBIDDEN'],
  X_TOO_NEW: [403, 'FORBIDDEN'],
  CAPTCHA_FAILED: [403, 'FORBIDDEN'],
  COOLDOWN: [429, 'RATE_LIMITED'],
  IP_LIMIT: [429, 'RATE_LIMITED'],
  GLOBAL_LIMIT: [429, 'RATE_LIMITED'],
  DRY: [503, 'INTERNAL'],
  PAUSED: [503, 'INTERNAL'],
  NOT_CONFIGURED: [503, 'INTERNAL'],
};

export const deny = (reason: FaucetDenyReason, message: string, retryAt: number | null = null) => {
  const [status, code] = BY_REASON[reason];
  return new FaucetHttpError(status, code, reason, message, retryAt);
};

export const badRequest = (m: string) => new FaucetHttpError(400, 'BAD_REQUEST', null, m);
export const forbidden = (m: string) => new FaucetHttpError(403, 'FORBIDDEN', null, m);
export const notFound = (m: string) => new FaucetHttpError(404, 'NOT_FOUND', null, m);

/** The user-facing English text of each refusal (also used by `GET /me`). */
export const REASON_TEXT: Record<FaucetDenyReason, string> = {
  BAD_ADDRESS: 'That is not a wallet address',
  NO_SESSION: 'Sign in with your wallet first',
  SESSION_MISMATCH: 'You are signed in with another address',
  X_NOT_LINKED: 'Link your X account first',
  X_TOO_NEW: 'X account too new',
  CAPTCHA_FAILED: 'Captcha check failed. Try again',
  COOLDOWN: 'Already claimed. Come back after the cooldown',
  IP_LIMIT: 'Too many claims from this network today',
  GLOBAL_LIMIT: 'The faucet hit its hourly limit. Try later',
  DRY: 'Faucet is dry — try later',
  PAUSED: 'Faucet is paused — try later',
  NOT_CONFIGURED: 'Faucet is not configured on this server',
};
