/**
 * Screener look (03 §2): ink (dark, the default for long reading of dense tables) or glass (the
 * light MAW look). Kept in localStorage; `index.html` applies it before first paint.
 */
import { create } from 'zustand';
import type { Theme } from '@degen/ui';
import { readJson, writeJson } from './storage';

export const THEME_KEY = 'theme';
export const DEFAULT_THEME: Theme = 'ink';

export function isTheme(v: unknown): v is Theme {
  return v === 'ink' || v === 'glass';
}

interface ThemeState {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggle: () => void;
}

export const useScreenerTheme = create<ThemeState>((set, get) => ({
  theme: readJson<Theme>(THEME_KEY, DEFAULT_THEME, isTheme),
  setTheme: (theme) => {
    writeJson(THEME_KEY, theme);
    set({ theme });
  },
  toggle: () => get().setTheme(get().theme === 'ink' ? 'glass' : 'ink'),
}));
