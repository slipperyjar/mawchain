import { useEffect, useState } from 'react';

/**
 * Shared clock for live relative times: one interval per period for the whole page instead of one
 * timer per <TimeAgo/>. Returns `Date.now()` refreshed every `periodMs`.
 */
const clocks = new Map<
  number,
  { now: number; subs: Set<(n: number) => void>; id: ReturnType<typeof setInterval> | null }
>();

function subscribe(periodMs: number, cb: (n: number) => void): () => void {
  let clock = clocks.get(periodMs);
  if (!clock) {
    clock = { now: Date.now(), subs: new Set(), id: null };
    clocks.set(periodMs, clock);
  }
  const c = clock;
  c.subs.add(cb);
  if (c.id === null) {
    c.id = setInterval(() => {
      c.now = Date.now();
      c.subs.forEach((s) => s(c.now));
    }, periodMs);
  }
  return () => {
    c.subs.delete(cb);
    if (c.subs.size === 0 && c.id !== null) {
      clearInterval(c.id);
      c.id = null;
    }
  };
}

export function useNow(periodMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => subscribe(periodMs, setNow), [periodMs]);
  return now;
}
