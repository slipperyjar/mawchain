/**
 * Cloudflare Turnstile server-side check (developers.cloudflare.com/turnstile, "Validate the
 * token"). Used before X sign-in when `TURNSTILE_SECRET` is set.
 */
import { badRequest, upstream } from './http.ts';
import type { FetchLike } from './x.ts';

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export async function verifyTurnstile(
  fetchFn: FetchLike,
  secret: string,
  token: unknown,
  ip: string | null,
): Promise<void> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    throw badRequest('Complete the check first.', 'CAPTCHA');
  }
  const form = new URLSearchParams({ secret, response: token });
  if (ip) form.set('remoteip', ip);
  let res: Response;
  try {
    res = await fetchFn(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw upstream('The bot check did not answer. Try again.');
  }
  if (!res.ok) throw upstream(`The bot check failed (${res.status}). Try again.`);
  const body = (await res.json()) as { success?: unknown };
  if (body.success !== true) throw badRequest('The check failed. Try again.', 'CAPTCHA');
}
