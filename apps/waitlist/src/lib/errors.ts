/** Human text for refused waitlist requests (02 §3.3 deny reasons). */
import { WaitlistError } from '@degen/sdk/waitlist';
import type { WaitlistDenyReason } from '@degen/types';

const TEXT: Record<WaitlistDenyReason, string> = {
  NO_SESSION: 'Your session ended. Continue with X again.',
  CLOSED: 'New sign-ups are paused right now.',
  CAPTCHA: 'The captcha check failed. Try it again.',
  REVIEW: 'Your entry is under review.',
  NO_AVATAR: 'X did not give us your picture.',
  BAD_EMAIL: 'Check the email address.',
  RATE_LIMITED: 'Too many tries. Wait a moment.',
  NOT_CONFIGURED: 'Sign-up is not open yet.',
};

export function errorText(e: unknown): string {
  if (e instanceof WaitlistError) {
    if (e.reason) return TEXT[e.reason];
    // an unknown refusal: its message is written for developers, the visitor gets plain words
    return 'The server hit a snag. Try again in a minute.';
  }
  if (e instanceof Error && e.name === 'AbortError') return 'Request cancelled.';
  return 'No connection. Check your network and try again.';
}

export function reasonOf(e: unknown): WaitlistDenyReason | null {
  return e instanceof WaitlistError ? e.reason : null;
}
