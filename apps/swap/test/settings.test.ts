import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  MAX_SLIPPAGE_BPS,
  SETTINGS_STORAGE_KEY,
  sanitizeSettings,
  useSwapSettings,
  validSlippage,
} from '../src/lib/settings.ts';

describe('swap settings', () => {
  beforeEach(() => {
    localStorage.clear();
    useSwapSettings.getState().reset();
  });

  it('accepts integer slippage in (0, 50 %]', () => {
    expect(validSlippage(50)).toBe(true);
    expect(validSlippage(MAX_SLIPPAGE_BPS)).toBe(true);
    expect(validSlippage(0)).toBe(false);
    expect(validSlippage(MAX_SLIPPAGE_BPS + 1)).toBe(false);
    expect(validSlippage(0.5)).toBe(false);
    expect(validSlippage('100')).toBe(false);
  });

  it('drops tampered values from storage', () => {
    expect(sanitizeSettings({ slippageBps: 99999, mode: 'yolo' })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ slippageBps: 300, mode: 'exactOut' })).toEqual({
      slippageBps: 300,
      mode: 'exactOut',
    });
  });

  it('persists the choice in localStorage', () => {
    useSwapSettings.getState().setSlippageBps(300);
    useSwapSettings.getState().setMode('exactOut');
    const saved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}') as {
      state?: { slippageBps?: number; mode?: string };
    };
    expect(saved.state).toMatchObject({ slippageBps: 300, mode: 'exactOut' });
  });

  it('ignores an invalid slippage update', () => {
    useSwapSettings.getState().setSlippageBps(-5);
    expect(useSwapSettings.getState().slippageBps).toBe(DEFAULT_SETTINGS.slippageBps);
  });
});
