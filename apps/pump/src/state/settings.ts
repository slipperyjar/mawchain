/**
 * Pump settings kept in this browser (Zustand + localStorage): trade presets and slippage, board
 * filters, coins this user reported as NSFW. Nothing here is money or a secret.
 */
import { DEFAULT_PRESETS, type TradePresets } from '@degen/ui';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export const SETTINGS_KEY = 'degen:pump:settings';
export const DEFAULT_SLIPPAGE_BPS = 200;

export interface BoardFilters {
  /** only coins with at least one social link */
  socials: boolean;
  /** minimum market cap in whole DEGEN (Dec string), '' = none */
  minMcap: string;
  /** hide coins with open NSFW reports (02 §2 `nsfwReports`) and the ones this user reported */
  hideNsfw: boolean;
}

export const DEFAULT_FILTERS: BoardFilters = { socials: false, minMcap: '', hideNsfw: true };

interface SettingsState {
  presets: TradePresets;
  slippageBps: number;
  filters: BoardFilters;
  /** TAs this browser reported as NSFW: hidden at once, before moderators act */
  reportedNsfw: string[];
  setPresets: (p: TradePresets) => void;
  setSlippage: (bps: number) => void;
  setFilters: (f: Partial<BoardFilters>) => void;
  markReportedNsfw: (ta: string) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      presets: DEFAULT_PRESETS,
      slippageBps: DEFAULT_SLIPPAGE_BPS,
      filters: DEFAULT_FILTERS,
      reportedNsfw: [],
      setPresets: (presets) => set({ presets }),
      setSlippage: (slippageBps) => set({ slippageBps }),
      setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
      markReportedNsfw: (ta) =>
        set((s) =>
          s.reportedNsfw.includes(ta) ? s : { reportedNsfw: [...s.reportedNsfw, ta].slice(-500) },
        ),
    }),
    {
      name: SETTINGS_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
