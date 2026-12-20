/**
 * Sessions (02 §6): the cookie format and its check live in `session-cookie.ts` (pure, also used by
 * the quests functions, P17); revoked signatures live in Redis under `KEYS.revokedSession(sig)` until
 * the cookie would have expired.
 */
import type { Redis } from './redis.ts';
import { KEYS } from './redis.ts';

export {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  readCookie,
  signSession,
  verifySession,
  type SessionClaims,
} from './session-cookie.ts';

export async function isRevoked(redis: Redis, sig: string): Promise<boolean> {
  return (await redis.exists(KEYS.revokedSession(sig))) === 1;
}

export async function revoke(redis: Redis, sig: string, exp: number): Promise<void> {
  const ttl = exp - Date.now();
  if (ttl > 0) await redis.set(KEYS.revokedSession(sig), '1', 'PX', ttl);
}
