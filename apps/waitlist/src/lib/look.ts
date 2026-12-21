/**
 * The two looks of the site, switched live from the dock in the corner (SiteShell):
 *
 * - **glass** (default): cyan fluted glass, ink type, white light (03 §2.2);
 * - **ink**: the black field and the cyan halftone of the ink reel, ice type (03 §11.5).
 *
 * The look lives on `<html>`: `data-look` for the site's own blocks and `data-theme` for the
 * `@degen/ui` tokens (`maw` = glass, `ink` = the ink variant). `public/look.js` sets both before
 * the first paint from `?look=` or the saved choice, so a prerendered page never flashes the other
 * look; this module switches them afterwards and lets React and canvas code follow.
 */
import { useSyncExternalStore } from 'react';

export type Look = 'glass' | 'ink';

export const LOOKS: readonly Look[] = ['glass', 'ink'];

/** localStorage key, shared with public/look.js. */
export const LOOK_KEY = 'maw.look';

/** Fired on window after every switch. */
export const LOOK_EVENT = 'maw:look';

export function parseLook(value: unknown): Look | null {
  return value === 'glass' || value === 'ink' ? value : null;
}

/** The look on the page now (glass on the server and before public/look.js ran). */
export function currentLook(): Look {
  if (typeof document === 'undefined') return 'glass';
  return parseLook(document.documentElement.dataset.look) ?? 'glass';
}

/**
 * Puts a look on `<html>` and the browser chrome colour. The colours of the `theme-color` meta
 * come from its `data-glass` / `data-ink` attributes in the page HTML (no colour literals here).
 */
export function applyLook(look: Look, doc: Document = document): void {
  const root = doc.documentElement;
  root.dataset.look = look;
  root.dataset.theme = look === 'ink' ? 'ink' : 'maw';
  const meta = doc.querySelector('meta[name="theme-color"]');
  const color = meta?.getAttribute(look === 'ink' ? 'data-ink' : 'data-glass');
  if (meta && color) meta.setAttribute('content', color);
}

/** Switches the look, remembers it on this device and tells the page. */
export function setLook(look: Look): void {
  applyLook(look);
  try {
    localStorage.setItem(LOOK_KEY, look);
  } catch {
    // storage off (private mode, blocked cookies): the look still holds on this page
  }
  window.dispatchEvent(new Event(LOOK_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(LOOK_EVENT, onChange);
  return () => window.removeEventListener(LOOK_EVENT, onChange);
}

/** The active look; glass while hydrating, so the server markup and the first render agree. */
export function useLook(): Look {
  return useSyncExternalStore(subscribe, currentLook, () => 'glass');
}
