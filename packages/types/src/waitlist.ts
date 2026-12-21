// Verbatim copy of the TS block of docs/knowledge/02-interfaces.md §3.3 (Waitlist API, pre-launch site).
// Do not edit here: change 02 first, add a §13 changelog entry, bump the minor version of @degen/types
// and list the affected blocks. test/verbatim.test.ts fails if this file and 02 drift apart.

import type { UnixMs } from './api';

export interface WaitlistMe {
  xHandle: string; xName: string;
  avatar: boolean;                     // an X picture is on file: GET /me/avatar serves it
  email: string | null;
  spot: number | null;                 // place in line from 1, by sign-up order; null while held for review
  status: 'ok' | 'review';
  joinedAt: UnixMs;
}

export interface WaitlistState {
  open: boolean;                       // sign-ups accepted: X keys and the database are configured, WAITLIST_OPEN is not 0
  total: number;                       // people in line, held accounts excluded
  xHandle: string | null;              // the project's X handle from chain.json; null while a placeholder
  turnstileSiteKey: string | null;     // when set, render Turnstile and send its token to /auth/x/start
  me: WaitlistMe | null;
  now: UnixMs;                         // server clock
}

export interface WaitlistStartResult { url: string }   // the X authorize URL; navigate the top window to it

/** `?x=` on the page after the X callback or a direct sign-in start (`limited`: too many tries). */
export type WaitlistXResult = 'linked' | 'denied' | 'expired' | 'failed' | 'closed' | 'limited';

/** Why a request is refused: `reason` of an error body. */
export type WaitlistDenyReason =
  | 'NO_SESSION' | 'CLOSED' | 'CAPTCHA' | 'REVIEW' | 'NO_AVATAR' | 'BAD_EMAIL' | 'RATE_LIMITED'
  | 'NOT_CONFIGURED';

export interface WaitlistErrorBody {
  error: { code: string; reason: WaitlistDenyReason | null; message: string; retryAt: UnixMs | null };
}
