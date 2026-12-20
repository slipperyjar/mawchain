/** Any error of the page in plain words. SDK messages are English; they are still cleaned. */
import { FaucetError, cleanText } from '@degen/sdk';
import type { FaucetStatus } from '@degen/types';
import { reasonText } from './words';

const DEFAULT_LIMITS = { minXAgeDays: 30, cooldownHours: 24, ipPerDay: 3 };

export function errorText(
  e: unknown,
  limits: Pick<FaucetStatus, 'minXAgeDays' | 'cooldownHours' | 'ipPerDay'> = DEFAULT_LIMITS,
): string {
  if (e instanceof FaucetError && e.reason) return reasonText(e.reason, limits);
  if (e instanceof FaucetError && e.status === 429) return 'Too many requests. Wait a moment.';
  if (e instanceof Error) {
    const msg = cleanText(e.message, 200);
    if (/rejected|denied|cancel/i.test(msg)) return 'You cancelled in the wallet.';
    if (/fetch|network|timeout/i.test(msg))
      return 'The faucet did not answer. Check your connection.';
    return msg || 'Something went wrong. Try again.';
  }
  return 'Something went wrong. Try again.';
}

/** When a refused claim may be retried (cooldown, hourly limit), from the error body. */
export function retryAtOf(e: unknown): number | null {
  return e instanceof FaucetError ? e.retryAt : null;
}
