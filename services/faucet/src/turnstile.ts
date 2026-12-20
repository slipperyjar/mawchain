/**
 * Cloudflare Turnstile server-side check (P09 §2). Tokens are single-use and live 300 s; the
 * client IP is passed as `remoteip`. Without TURNSTILE_SECRET the check is off — allowed on localnet
 * only (env.ts reports the variable missing elsewhere and claims answer 503).
 */
import type { FetchLike } from '@degen/sdk';

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export interface CaptchaResult {
  ok: boolean;
  /** Cloudflare error codes (logged, never shown raw). */
  codes: string[];
}

export type Captcha = (token: string, ip: string) => Promise<CaptchaResult>;

export function createTurnstile(
  secret: string | null,
  fetchImpl: FetchLike = globalThis.fetch,
): Captcha {
  if (!secret) return async () => ({ ok: true, codes: ['disabled'] });
  return async (token, ip) => {
    if (!token || token.length > 2048) return { ok: false, codes: ['missing-input-response'] };
    const body = new URLSearchParams({ secret, response: token, remoteip: ip });
    try {
      const res = await fetchImpl(SITEVERIFY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(8000),
      });
      const j = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
      return { ok: j.success === true, codes: j['error-codes'] ?? [] };
    } catch (e) {
      // Fail closed: an unreachable Cloudflare must not open the faucet.
      return { ok: false, codes: [`unreachable: ${e instanceof Error ? e.message : String(e)}`] };
    }
  };
}
