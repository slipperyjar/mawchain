/**
 * localStorage access that never throws (private mode, quota, disabled storage in in-app browsers)
 * plus JSON helpers with a validator, so a corrupted entry falls back to the default.
 */
export const STORAGE_PREFIX = 'degen:screener:';

export function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readJson<T>(key: string, fallback: T, valid: (v: unknown) => v is T): T {
  const s = storage();
  if (!s) return fallback;
  try {
    const raw = s.getItem(STORAGE_PREFIX + key);
    if (raw === null) return fallback;
    const v: unknown = JSON.parse(raw);
    return valid(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    storage()?.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    // quota or disabled storage: the in-memory state still works for this tab
  }
}

export function removeKey(key: string): void {
  try {
    storage()?.removeItem(STORAGE_PREFIX + key);
  } catch {
    // ignore
  }
}
