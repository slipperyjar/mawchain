/**
 * Chain parameters the API needs (names grace period), read from chain REST and cached for
 * 10 minutes; falls back to the genesis default (01 §9: 30 days) while REST is unreachable.
 */
import { restGet } from '@degen/service-shared';
import type { Deps } from './context.ts';

const DEFAULT_GRACE_MS = 30 * 86_400_000;
let grace: { at: number; ms: number } | null = null;

/** "2592000s" → ms */
export const durationMs = (s: string | undefined): number | null => {
  const m = /^(\d+)(?:\.(\d+))?s$/.exec(s ?? '');
  return m ? Number(m[1]) * 1000 : null;
};

export async function namesGraceMs(d: Deps, now = Date.now()): Promise<number> {
  if (grace && now - grace.at < 600_000) return grace.ms;
  try {
    const r = await restGet<{ params?: { grace_period?: string } }>(
      d.env.restUrl,
      '/degen/names/v1/params',
      { retries: 0, timeoutMs: 2_000 },
    );
    grace = { at: now, ms: durationMs(r.params?.grace_period) ?? DEFAULT_GRACE_MS };
  } catch {
    grace = { at: now - 540_000, ms: grace?.ms ?? DEFAULT_GRACE_MS }; // retry in a minute
  }
  return grace.ms;
}
