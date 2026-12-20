/**
 * Faucet refusals and X linking results in plain words (P09 §3). The service sends machine reasons
 * (02 §3.1 `FaucetDenyReason`); the page never shows a raw code.
 */
import type { FaucetDenyReason, FaucetStatus } from '@degen/types';

type Limits = Pick<FaucetStatus, 'minXAgeDays' | 'cooldownHours' | 'ipPerDay'>;

export function reasonText(reason: FaucetDenyReason, limits: Limits): string {
  switch (reason) {
    case 'NO_SESSION':
      return 'Sign in with your wallet first.';
    case 'SESSION_MISMATCH':
      return 'You are signed in with another address. Sign in with this one.';
    case 'X_NOT_LINKED':
      return 'Link your X account first.';
    case 'X_TOO_NEW':
      return `X account too new: it must be at least ${limits.minXAgeDays} days old.`;
    case 'COOLDOWN':
      return `Already claimed. One claim per ${limits.cooldownHours} hours.`;
    case 'IP_LIMIT':
      return `Too many claims from your network today (${limits.ipPerDay} a day). Try again tomorrow.`;
    case 'GLOBAL_LIMIT':
      return 'The faucet hit its hourly limit. Try again in a few minutes.';
    case 'CAPTCHA_FAILED':
      return 'The captcha check failed. Solve it again.';
    case 'BAD_ADDRESS':
      return 'That is not a valid address.';
    case 'DRY':
      return 'Faucet is dry — try later.';
    case 'PAUSED':
      return 'The faucet is paused. Try again later.';
    case 'NOT_CONFIGURED':
      return 'The faucet is not set up on this network yet.';
  }
}

/** Reasons the page resolves in an earlier step; the claim step lists only the rest. */
export const STEP_REASONS: ReadonlySet<FaucetDenyReason> = new Set<FaucetDenyReason>([
  'NO_SESSION',
  'SESSION_MISMATCH',
  'X_NOT_LINKED',
]);

/** `?x=` result of the X linking redirect (02 §6). */
export function xResultText(x: string, reason: string | null): { ok: boolean; text: string } {
  if (x === 'linked') return { ok: true, text: 'X account linked.' };
  switch (reason) {
    case 'denied':
      return { ok: false, text: 'X linking was cancelled on X.' };
    case 'taken':
      return { ok: false, text: 'This X account is already linked to another address.' };
    case 'state':
      return { ok: false, text: 'The X sign-in expired. Try again.' };
    case 'signin':
      return { ok: false, text: 'Your session ended. Sign in again, then link X.' };
    case 'not_configured':
      return { ok: false, text: 'X linking is not set up on this network yet.' };
    default:
      return { ok: false, text: 'X did not answer. Try again.' };
  }
}

/** Time left in words, for cooldown timers: `5h 03m`, `12m 05s`, `45s`. */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return `${h}h ${pad(m)}m`;
  if (m > 0) return `${m}m ${pad(sec)}s`;
  return `${sec}s`;
}
