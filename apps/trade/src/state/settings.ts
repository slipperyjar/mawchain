/**
 * Terminal settings (P13 §1, §3–§5). Two parts:
 *
 * - `terminal`: the `TerminalSettings` DTO (presets, slippage, per-column Pulse config, hotkeys,
 *   sound). Kept in localStorage; with an ADR-036 session of the main wallet it follows
 *   `/v1/me/settings/terminal` (the server copy wins on sign-in, later changes are written back).
 * - `prefs`: this browser only (risk thresholds, alerts, chart toggles, the hotkey preset).
 */
import type { TerminalSettings, Timeframe } from '@degen/types';
import {
  DEFAULT_RISK_THRESHOLDS,
  setSoundEnabled,
  type RiskThresholds,
  type Theme,
} from '@degen/ui';
import { create } from 'zustand';
import {
  DEFAULT_ALERT_SETTINGS,
  MAX_LEVEL_ALERTS,
  isLevelAlert,
  sanitizeAlertSettings,
  type AlertSettings,
  type LevelAlert,
} from '../lib/alerts';
import {
  BUY_PRESET_COUNT,
  DEFAULT_SLIPPAGE_CURVE_BPS,
  DEFAULT_SLIPPAGE_POOL_BPS,
  clampSlippage,
  normalizeBuyPresets,
  normalizeSellPresets,
} from '../lib/presets';
import { readJson, writeJson } from '../lib/storage';

/** Same cap as the API for `pulseFilters` (JSON bytes). */
export const PULSE_FILTERS_MAX_BYTES = 4096;

export type FullTerminalSettings = Required<TerminalSettings>;

export const DEFAULT_TERMINAL: FullTerminalSettings = {
  presets: { buy: normalizeBuyPresets(null), sell: normalizeSellPresets(null) },
  slippageBps: DEFAULT_SLIPPAGE_CURVE_BPS,
  slippagePoolBps: DEFAULT_SLIPPAGE_POOL_BPS,
  pulseFilters: {},
  hotkeys: false,
  sound: false,
};

function byteLength(v: unknown): number {
  return new TextEncoder().encode(JSON.stringify(v)).length;
}

/** Any (stored, server) value → complete, valid settings. */
export function normalizeTerminal(input: unknown): FullTerminalSettings {
  const o = (typeof input === 'object' && input !== null ? input : {}) as Partial<TerminalSettings>;
  const pf =
    typeof o.pulseFilters === 'object' && o.pulseFilters !== null && !Array.isArray(o.pulseFilters)
      ? o.pulseFilters
      : {};
  return {
    presets: {
      buy: normalizeBuyPresets(o.presets?.buy),
      sell: normalizeSellPresets(o.presets?.sell),
    },
    slippageBps: clampSlippage(o.slippageBps, DEFAULT_SLIPPAGE_CURVE_BPS),
    slippagePoolBps: clampSlippage(o.slippagePoolBps, DEFAULT_SLIPPAGE_POOL_BPS),
    pulseFilters: byteLength(pf) <= PULSE_FILTERS_MAX_BYTES ? pf : {},
    hotkeys: o.hotkeys === true,
    sound: o.sound === true,
  };
}

export type ChartMode = 'price' | 'mcap';
const TIMEFRAMES: readonly Timeframe[] = ['1s', '15s', '1m', '5m', '15m', '1h', '4h', '1d'];

export interface LocalPrefs {
  risk: RiskThresholds;
  alerts: AlertSettings;
  levels: LevelAlert[];
  /** chart: show the tracked wallets' trades */
  showTracked: boolean;
  chartMode: ChartMode;
  timeframe: Timeframe;
  /** buy preset the hotkey B uses (0..3, picked with 1–4) */
  presetIdx: number;
  /** page theme: the dark ink variant (default for the terminal) or the cyan glass (03 §2) */
  theme: Theme;
}

export const DEFAULT_PREFS: LocalPrefs = {
  risk: DEFAULT_RISK_THRESHOLDS,
  alerts: DEFAULT_ALERT_SETTINGS,
  levels: [],
  showTracked: true,
  chartMode: 'mcap',
  timeframe: '1m',
  presetIdx: 0,
  theme: 'ink',
};

const isPair = (v: unknown): v is [number, number] =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 100) &&
  (v[0] as number) <= (v[1] as number);

export function sanitizeRisk(v: unknown): RiskThresholds {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Partial<Record<string, unknown>>;
  const out = { ...DEFAULT_RISK_THRESHOLDS };
  for (const k of Object.keys(DEFAULT_RISK_THRESHOLDS) as Array<keyof RiskThresholds>) {
    const p = o[k];
    if (isPair(p)) out[k] = [p[0], p[1]];
  }
  return out;
}

export function sanitizePrefs(v: unknown): LocalPrefs {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Partial<
    Record<keyof LocalPrefs, unknown>
  >;
  const levels = Array.isArray(o.levels)
    ? o.levels.filter(isLevelAlert).slice(0, MAX_LEVEL_ALERTS)
    : [];
  const idx = o.presetIdx;
  return {
    risk: sanitizeRisk(o.risk),
    alerts: sanitizeAlertSettings(o.alerts),
    levels,
    showTracked: typeof o.showTracked === 'boolean' ? o.showTracked : DEFAULT_PREFS.showTracked,
    chartMode:
      o.chartMode === 'price' || o.chartMode === 'mcap' ? o.chartMode : DEFAULT_PREFS.chartMode,
    timeframe: TIMEFRAMES.includes(o.timeframe as Timeframe)
      ? (o.timeframe as Timeframe)
      : DEFAULT_PREFS.timeframe,
    presetIdx:
      typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < BUY_PRESET_COUNT
        ? idx
        : 0,
    theme: o.theme === 'glass' || o.theme === 'ink' ? o.theme : DEFAULT_PREFS.theme,
  };
}

const TERMINAL_KEY = 'settings';
const PREFS_KEY = 'prefs';

export interface SettingsState {
  terminal: FullTerminalSettings;
  /** address whose server copy is loaded; null while signed out */
  syncedFor: string | null;
  prefs: LocalPrefs;
  setTerminal: (patch: Partial<TerminalSettings>) => void;
  /** server copy after sign-in */
  loadTerminal: (s: TerminalSettings, syncedFor: string) => void;
  setSyncedFor: (addr: string | null) => void;
  setPrefs: (patch: Partial<LocalPrefs>) => void;
  addLevel: (a: LevelAlert) => boolean;
  removeLevel: (id: string) => void;
  markLevelFired: (id: string, at: number) => void;
}

function applySound(on: boolean): void {
  setSoundEnabled(on);
}

const initialTerminal = readJson(TERMINAL_KEY, DEFAULT_TERMINAL, normalizeTerminal);
applySound(initialTerminal.sound);

export const useSettings = create<SettingsState>((set, get) => ({
  terminal: initialTerminal,
  syncedFor: null,
  prefs: readJson(PREFS_KEY, DEFAULT_PREFS, sanitizePrefs),
  setTerminal: (patch) => {
    const next = normalizeTerminal({ ...get().terminal, ...patch });
    writeJson(TERMINAL_KEY, next);
    if (next.sound !== get().terminal.sound) applySound(next.sound);
    set({ terminal: next });
  },
  loadTerminal: (s, syncedFor) => {
    const next = normalizeTerminal(s);
    writeJson(TERMINAL_KEY, next);
    applySound(next.sound);
    set({ terminal: next, syncedFor });
  },
  setSyncedFor: (addr) => set({ syncedFor: addr }),
  setPrefs: (patch) => {
    const next = sanitizePrefs({ ...get().prefs, ...patch });
    writeJson(PREFS_KEY, next);
    set({ prefs: next });
  },
  addLevel: (a) => {
    const levels = get().prefs.levels;
    if (levels.length >= MAX_LEVEL_ALERTS) return false;
    get().setPrefs({ levels: [...levels, a] });
    return true;
  },
  removeLevel: (id) => get().setPrefs({ levels: get().prefs.levels.filter((l) => l.id !== id) }),
  markLevelFired: (id, at) =>
    get().setPrefs({
      levels: get().prefs.levels.map((l) => (l.id === id ? { ...l, firedAt: at } : l)),
    }),
}));

/** Slippage for a venue (curve vs pool). */
export function slippageFor(t: FullTerminalSettings, venue: 'curve' | 'amm' | null): number {
  return venue === 'amm' ? t.slippagePoolBps : t.slippageBps;
}
