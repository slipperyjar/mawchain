/**
 * The referral code from `?ref=CODE` (02 §8 `links.quests(code)`): kept in localStorage until the
 * visitor joins, then sent once with the join request. The server binds it only when the profile
 * is created, so a later code never changes the referrer.
 */
const KEY = 'degen:quests:ref';
const CODE = /^[a-z0-9]{6,16}$/;

export function normalizeRef(raw: string | null | undefined): string | null {
  const code = (raw ?? '').trim().toLowerCase();
  return CODE.test(code) ? code : null;
}

export function storeRef(
  raw: string | null | undefined,
  storage: Storage = localStorage,
): string | null {
  const code = normalizeRef(raw);
  if (code) {
    try {
      storage.setItem(KEY, code);
    } catch {
      // private mode: the code still rides along in this page's URL
    }
  }
  return code;
}

export function readRef(storage: Storage = localStorage): string | null {
  try {
    return normalizeRef(storage.getItem(KEY));
  } catch {
    return null;
  }
}

export function clearRef(storage: Storage = localStorage): void {
  try {
    storage.removeItem(KEY);
  } catch {
    // nothing stored
  }
}
