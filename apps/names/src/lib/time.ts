/** Proto timestamps and durations → milliseconds, and the expiry wording of the names app. */

export const DAY_MS = 86_400_000;
/** Names expiring sooner than this are highlighted with `--wait` (P16 §3). */
export const EXPIRING_SOON_MS = 30 * DAY_MS;

export interface TimestampLike {
  seconds: string;
  nanos: number;
}

export function tsToMs(ts: TimestampLike | undefined | null): number | null {
  if (!ts || !/^-?\d+$/.test(ts.seconds)) return null;
  return Number(BigInt(ts.seconds) * 1000n) + Math.floor((ts.nanos ?? 0) / 1_000_000);
}

export const durationMs = tsToMs;

const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "in 23 days", "in 5 hours", "in 12 minutes"; "now" at or past the moment. */
export function untilText(targetMs: number, now: number): string {
  const ms = targetMs - now;
  if (ms <= 0) return 'now';
  if (ms >= 2 * DAY_MS) return `in ${unit(Math.floor(ms / DAY_MS), 'day')}`;
  if (ms >= 2 * 3_600_000) return `in ${unit(Math.floor(ms / 3_600_000), 'hour')}`;
  return `in ${unit(Math.max(1, Math.floor(ms / 60_000)), 'minute')}`;
}

/** "Dec 9, 2027" in the visitor's locale; UTC so the date matches the chain. */
export function dateText(ms: number): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(ms);
}

export function isExpiringSoon(expiresAt: number, now: number): boolean {
  return expiresAt - now < EXPIRING_SOON_MS;
}
