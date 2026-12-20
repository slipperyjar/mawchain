import { useEffect, useRef, useState } from 'react';

/**
 * Tracks which row keys appeared since the previous render so new trades/rows can flash (03 §5).
 * The first render never flashes. Keys stay «fresh» for `durationMs`.
 */
export function useFlashKeys(
  keys: readonly string[],
  durationMs = 600,
  disabled = false,
): Set<string> {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const known = seen.current;
    if (known === null) {
      seen.current = new Set(keys);
      return;
    }
    const added = keys.filter((k) => !known.has(k));
    keys.forEach((k) => known.add(k));
    if (disabled || added.length === 0) return;
    setFresh((prev) => new Set([...prev, ...added]));
    const id = setTimeout(() => {
      setFresh((prev) => {
        const next = new Set(prev);
        added.forEach((k) => next.delete(k));
        return next;
      });
    }, durationMs);
    return () => clearTimeout(id);
  }, [keys, durationMs, disabled]);

  return fresh;
}
