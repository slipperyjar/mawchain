/**
 * Copying secrets (P08 §6): the seed phrase or key is written to the clipboard and wiped 60 s later
 * if the clipboard still holds it (when the browser lets us read it back) or unconditionally
 * otherwise. Plain addresses use `copyText` of `@degen/ui`.
 */
import { CLIPBOARD_CLEAR_MS } from './constants.ts';

let clearTimer: ReturnType<typeof setTimeout> | null = null;

export async function copySecret(
  secret: string,
  clearAfterMs = CLIPBOARD_CLEAR_MS,
): Promise<boolean> {
  const clip = globalThis.navigator?.clipboard;
  if (!clip?.writeText) return false;
  try {
    await clip.writeText(secret);
  } catch {
    return false;
  }
  if (clearTimer) clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    clearTimer = null;
    void (async () => {
      try {
        const current = clip.readText ? await clip.readText().catch(() => null) : null;
        if (current === null || current === secret) await clip.writeText('');
      } catch {
        // The page lost focus or permission: nothing more we can do from here.
      }
    })();
  }, clearAfterMs);
  return true;
}
