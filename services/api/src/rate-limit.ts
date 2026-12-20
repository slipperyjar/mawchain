/**
 * Fixed-window rate limits in Redis (02 §3: 60 rps burst and 600 per minute per IP; comment limits
 * per address). Every window is one INCR + PEXPIRE in a pipeline; all API instances share them.
 */
import { KEYS, type Redis } from '@degen/service-shared';
import { rateLimited } from './errors.ts';

export interface Limit {
  windowMs: number;
  max: number;
}

/** Public per-IP windows from env (defaults 60 per second, 600 per minute). */
export const publicLimits = (rl: { perSecond: number; perMinute: number }): Limit[] => [
  { windowMs: 1_000, max: rl.perSecond },
  { windowMs: 60_000, max: rl.perMinute },
];

/** Counts one hit in every window; throws RATE_LIMITED (with retry-after) when any is full. */
export async function hit(
  redis: Redis,
  bucket: string,
  key: string,
  limits: readonly Limit[],
  now = Date.now(),
): Promise<void> {
  const p = redis.pipeline();
  for (const l of limits) {
    const win = Math.floor(now / l.windowMs);
    const k = KEYS.rate(bucket, key, win);
    p.incr(k);
    p.pexpire(k, l.windowMs + 1_000);
  }
  const res = (await p.exec()) ?? [];
  limits.forEach((l, i) => {
    const n = Number(res[i * 2]?.[1] ?? 0);
    if (n > l.max) {
      const retry = Math.max(1, Math.ceil((l.windowMs - (now % l.windowMs)) / 1000));
      throw rateLimited(`too many requests: at most ${l.max} per ${l.windowMs / 1000} s`, retry);
    }
  });
}
