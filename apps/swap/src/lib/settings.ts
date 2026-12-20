/**
 * Swap settings (P10 §3): slippage tolerance and the exact-in / exact-out mode, kept in
 * localStorage so they survive reloads. Values are validated on read: a hand-edited or stale
 * entry falls back to the defaults instead of breaking the form.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type SwapMode = 'exactIn' | 'exactOut';

/** Preset slippage values in bps: 0.5 %, 1 %, 3 %. */
export const SLIPPAGE_PRESETS = [50, 100, 300] as const;
export const DEFAULT_SLIPPAGE_BPS = 100;
/** Above this the settings show a warning (P10 §3: "a warning above 5%"). */
export const HIGH_SLIPPAGE_BPS = 500;
/** Hard cap of a custom value: 50 %. */
export const MAX_SLIPPAGE_BPS = 5000;

export const SETTINGS_STORAGE_KEY = 'degen:swap:settings';

export interface SwapSettings {
  slippageBps: number;
  mode: SwapMode;
}

export interface SwapSettingsStore extends SwapSettings {
  setSlippageBps: (bps: number) => void;
  setMode: (mode: SwapMode) => void;
  reset: () => void;
}

export const DEFAULT_SETTINGS: SwapSettings = {
  slippageBps: DEFAULT_SLIPPAGE_BPS,
  mode: 'exactIn',
};

export function validSlippage(bps: unknown): bps is number {
  return typeof bps === 'number' && Number.isInteger(bps) && bps > 0 && bps <= MAX_SLIPPAGE_BPS;
}

/** Sanitizes whatever localStorage held. */
export function sanitizeSettings(raw: unknown): SwapSettings {
  const v = (raw ?? {}) as Partial<Record<keyof SwapSettings, unknown>>;
  return {
    slippageBps: validSlippage(v.slippageBps) ? v.slippageBps : DEFAULT_SETTINGS.slippageBps,
    mode: v.mode === 'exactOut' ? 'exactOut' : 'exactIn',
  };
}

export const useSwapSettings = create<SwapSettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      setSlippageBps: (bps) => {
        if (validSlippage(bps)) set({ slippageBps: bps });
      },
      setMode: (mode) => set({ mode }),
      reset: () => set({ ...DEFAULT_SETTINGS }),
    }),
    {
      name: SETTINGS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ slippageBps: s.slippageBps, mode: s.mode }),
      merge: (persisted, current) => ({ ...current, ...sanitizeSettings(persisted) }),
    },
  ),
);
