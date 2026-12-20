import { useSyncExternalStore } from 'react';
import type { Theme } from '../tokens';

function read(): Theme {
  if (typeof document === 'undefined') return 'glass';
  const t = document.documentElement.dataset.theme;
  return t === 'ink' || t === 'dark' ? 'ink' : 'glass';
}

function subscribe(cb: () => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => mo.disconnect();
}

/**
 * The active page theme (03 §2): `ink` when `<html data-theme="ink">` (or its alias `dark`),
 * otherwise `glass`. Canvas
 * consumers (charts) use it to pick `themeColors()`; it updates when the attribute changes.
 */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, read, () => 'glass');
}
