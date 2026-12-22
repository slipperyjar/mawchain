/**
 * The X sign-in result: `?x=` comes back from the X callback, or from a direct start that could not
 * go on to X. It is read once and removed from the address bar (with a leftover `?ref=` from an old
 * invite link), so a shared URL never carries someone else's state.
 */
import type { WaitlistXResult } from '@degen/types';

const X_RESULTS: ReadonlySet<string> = new Set<WaitlistXResult>([
  'linked',
  'denied',
  'expired',
  'failed',
  'closed',
  'limited',
]);

/** Reads `?x=` once on load and strips it (and `?ref=`) from the URL, keeping the hash. */
export function takeLandingParams(): { x: WaitlistXResult | null } {
  const url = new URL(window.location.href);
  const xRaw = url.searchParams.get('x');
  const x = xRaw && X_RESULTS.has(xRaw) ? (xRaw as WaitlistXResult) : null;
  if (url.searchParams.has('ref') || url.searchParams.has('x')) {
    url.searchParams.delete('ref');
    url.searchParams.delete('x');
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }
  return { x };
}

export const X_RESULT_TEXT: Record<WaitlistXResult, { ok: boolean; title: string; text: string }> =
  {
    linked: { ok: true, title: 'You are in line', text: 'Your card is ready. Post it on X.' },
    denied: {
      ok: false,
      title: 'Sign-in cancelled',
      text: 'X did not grant access. Try again when ready.',
    },
    expired: {
      ok: false,
      title: 'Sign-in expired',
      text: 'The X sign-in took too long. Start it again.',
    },
    failed: {
      ok: false,
      title: 'Sign-in failed',
      text: 'X did not answer. Try again in a minute.',
    },
    closed: { ok: false, title: 'Line paused', text: 'New sign-ups are paused right now.' },
    limited: {
      ok: false,
      title: 'Too many tries',
      text: 'Wait ten minutes, then sign in again.',
    },
  };
