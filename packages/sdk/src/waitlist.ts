/**
 * DegenWaitlist: client of the pre-launch site's Worker API (02 §3.3) — the line and the caller's
 * spot, X sign-in, the caller's X picture for the share card, the launch-day email and
 * self-service deletion.
 *
 * The API lives on the site's own origin under `/api` (`https://waitlist.{DOMAIN}/api`), so the
 * session cookie `wl_session` rides along with `credentials: 'include'`. The Worker decides who is
 * in line and at which spot; the client only reads it.
 */
import { appUrl, getEnv, type DegenEnv } from '@degen/config';
import type {
  WaitlistDenyReason,
  WaitlistMe,
  WaitlistStartResult,
  WaitlistState,
} from '@degen/types';
import { DegenError } from './errors.ts';
import {
  isNotJson,
  notJsonMessage,
  request,
  type FetchLike,
  type HttpOptions,
  type RequestOptions,
} from './http.ts';

/** Largest picture `avatar()` accepts, the Worker's own cap (02 §3.3). */
export const WAITLIST_AVATAR_MAX_BYTES = 1_048_576;
const AVATAR_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export interface DegenWaitlistOptions {
  /** Environment of the default base URL (`{waitlist site URL}/api`). Default: the current env. */
  env?: DegenEnv;
  /** Overrides the base URL, e.g. `${location.origin}/api` on the site itself. */
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retries?: number;
  /** Default 'include' (the session cookie). */
  credentials?: RequestCredentials;
}

const REASONS: ReadonlySet<string> = new Set<WaitlistDenyReason>([
  'NO_SESSION',
  'CLOSED',
  'CAPTCHA',
  'REVIEW',
  'NO_AVATAR',
  'BAD_EMAIL',
  'RATE_LIMITED',
  'NOT_CONFIGURED',
]);

/**
 * A refused waitlist request (02 §3.3): `status` is the HTTP status, `code` the 02 §1.5 code,
 * `reason` why (null for generic errors), `retryAt` when to try again (429).
 */
export class WaitlistError extends DegenError {
  readonly status: number;
  readonly reason: WaitlistDenyReason | null;
  readonly retryAt: number | null;
  constructor(
    status: number,
    code: string,
    message: string,
    reason: WaitlistDenyReason | null = null,
    retryAt: number | null = null,
  ) {
    super(code, message);
    this.status = status;
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

/** An error body of the Worker (02 §3.3) → `WaitlistError`. */
function toError(status: number, body: unknown): WaitlistError {
  const e = (
    body as {
      error?: {
        code?: string;
        message?: string;
        reason?: string | null;
        retryAt?: number | null;
      };
    } | null
  )?.error;
  const reason = e?.reason && REASONS.has(e.reason) ? (e.reason as WaitlistDenyReason) : null;
  return new WaitlistError(
    status,
    e?.code ?? (status >= 500 ? 'INTERNAL' : 'BAD_REQUEST'),
    e?.message ?? `waitlist request failed with HTTP ${status}`,
    reason,
    typeof e?.retryAt === 'number' ? e.retryAt : null,
  );
}

export class DegenWaitlist {
  readonly baseUrl: string;
  private readonly http: HttpOptions;

  constructor(opts: DegenWaitlistOptions = {}) {
    const base =
      opts.baseUrl ?? `${appUrl('waitlist', opts.env ?? getEnv()).replace(/\/+$/, '')}/api`;
    this.baseUrl = base.replace(/\/+$/, '');
    this.http = {
      fetch: opts.fetch,
      timeoutMs: opts.timeoutMs ?? 15_000,
      retries: opts.retries ?? 2,
      credentials: opts.credentials ?? 'include',
    };
  }

  private async call<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await request(this.baseUrl, path, opts, this.http);
    if (res.status >= 200 && res.status < 300) {
      if (isNotJson(res)) throw new WaitlistError(502, 'BAD_RESPONSE', notJsonMessage(path));
      return res.body as T;
    }
    throw toError(res.status, res.body);
  }

  /** Line size and the caller with their spot, when signed in. */
  state(signal?: AbortSignal): Promise<WaitlistState> {
    return this.call('/state', { signal });
  }

  /**
   * The direct X sign-in link (`GET /auth/x/start`): navigating the top window here lands on X's
   * consent screen in one hop. Use it when the site has no Turnstile; with Turnstile, solve the
   * captcha and call `startXSignIn`.
   */
  xSignInUrl(): string {
    return `${this.baseUrl}/auth/x/start`;
  }

  /**
   * Starts X sign-in: returns the X authorize URL to navigate the top window to.
   * `turnstileToken` is required when the site shows Turnstile (`state.turnstileSiteKey`).
   */
  startXSignIn(input: { turnstileToken?: string | null } = {}): Promise<WaitlistStartResult> {
    const body: { turnstileToken?: string } = {};
    if (input.turnstileToken) body.turnstileToken = input.turnstileToken;
    return this.call('/auth/x/start', { method: 'POST', body });
  }

  async logout(): Promise<void> {
    await this.call('/auth/logout', { method: 'POST', body: {} });
  }

  /**
   * The caller's X picture as a same-origin image (for drawing on a canvas), or `null` when there
   * is none (`NO_AVATAR`). Anything that is not a JPEG, PNG, WebP or GIF under 1 MB is refused.
   */
  async avatar(signal?: AbortSignal): Promise<Blob | null> {
    const doFetch: FetchLike = this.http.fetch ?? ((input, init) => globalThis.fetch(input, init));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.http.timeoutMs ?? 15_000);
    const onAbort = () => ctrl.abort(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await doFetch(`${this.baseUrl}/me/avatar`, {
        headers: { accept: 'image/*' },
        signal: ctrl.signal,
        ...(this.http.credentials ? { credentials: this.http.credentials } : {}),
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        const text = await res.text();
        let body: unknown = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = null;
        }
        throw toError(res.status, body);
      }
      const type = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
      if (!type || !AVATAR_TYPES.has(type)) {
        throw new WaitlistError(502, 'INTERNAL', 'the avatar is not an image');
      }
      const blob = await res.blob();
      if (blob.size === 0 || blob.size > WAITLIST_AVATAR_MAX_BYTES) {
        throw new WaitlistError(502, 'INTERNAL', 'the avatar is empty or too large');
      }
      return blob.type ? blob : new Blob([blob], { type });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Sets the launch-day email, or removes it with `null`. */
  setEmail(email: string | null): Promise<WaitlistMe> {
    return this.call('/me/email', { method: 'PUT', body: { email } });
  }

  /** Deletes the caller's entry and everything tied to it; the session ends. */
  async deleteMe(): Promise<void> {
    await this.call('/me/delete', { method: 'POST', body: { confirm: true } });
  }
}
