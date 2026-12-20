import { useEffect, useState } from 'react';

/** `value` after it stopped changing for `ms` milliseconds (plus whether a change is pending). */
export function useDebounced<T>(
  value: T,
  ms: number,
  equal: (a: T, b: T) => boolean = Object.is,
): [T, boolean] {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (equal(value, debounced)) return;
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms, debounced, equal]);
  return [debounced, !equal(value, debounced)];
}
