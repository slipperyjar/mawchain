/**
 * Sessions (02 §6): cookie `degen_session = base64url(JSON{addr,exp}).base64url(HMAC-SHA256)`,
 * 30 days, `Domain=.{DOMAIN}; HttpOnly; Secure; SameSite=Lax; Path=/` (no Domain/Secure on
 * localhost). The format, the check (`timingSafeEqual`) and revocation live in
 * `@degen/service-shared/session` because the faucet (P09) reads the same cookie; logout revokes
 * the signature in Redis until the cookie would have expired.
 */
import { BRAND } from '@degen/config';
import { SESSION_COOKIE, type ApiEnv } from '@degen/service-shared';

export {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  isRevoked,
  readCookie,
  revoke,
  signSession,
  verifySession,
  type SessionClaims,
} from '@degen/service-shared';

/** Set-Cookie value for the session (or for clearing it when `value` is empty). */
export function sessionCookie(env: Pick<ApiEnv, 'env'>, value: string, maxAgeSec: number): string {
  const local = env.env === 'local';
  const attrs = [
    `${SESSION_COOKIE}=${value}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSec}`,
  ];
  if (!local) attrs.push(`Domain=.${BRAND.domain}`, 'Secure');
  return attrs.join('; ');
}
