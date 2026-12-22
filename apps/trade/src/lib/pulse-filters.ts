/**
 * Pulse column filters (P13 §2): age, mcap, volume, holders, top-10 %, creator %, snipers, socials,
 * include/exclude keywords, image only. The API subset (`GET /pulse` and the live upserts share it)
 * narrows the snapshot on the server; the rest is applied here to the snapshot and every live upsert,
 * so a column never shows a card its filter rejects.
 *
 * Stored per column with the column's quick-buy preset in `TerminalSettings.pulseFilters`
 * (`{ new: ColumnConfig, stretch: …, migrated: … }`, 02 §2), or locally without a session.
 */
import { compareDec } from '@degen/sdk/amount';
import { isBuyPreset } from './presets';
import type { PulseFilters } from '@degen/sdk';
import type { PulseColumn, TokenWithStats } from '@degen/types';

export const PULSE_COLUMNS: readonly PulseColumn[] = ['new', 'stretch', 'migrated'];

export const COLUMN_TITLE: Record<PulseColumn, string> = {
  new: 'New pairs',
  stretch: 'Final stretch',
  migrated: 'Migrated',
};

export interface PulseFilterState {
  /** token age bounds, minutes */
  minAgeMin?: number;
  maxAgeMin?: number;
  /** DEGEN, Dec strings */
  minMcap?: string;
  maxMcap?: string;
  /** 24 h volume, DEGEN */
  minVolume?: string;
  maxVolume?: string;
  minHolders?: number;
  /** percent, Dec strings */
  maxTop10Pct?: string;
  maxCreatorPct?: string;
  maxSnipers?: number;
  hasSocials?: boolean;
  include?: string[];
  exclude?: string[];
  imageOnly?: boolean;
}

export interface ColumnConfig {
  filters: PulseFilterState;
  /** quick-buy amount of the column, DEGEN */
  preset: string;
}

export const DEFAULT_COLUMN_PRESET = '10';
export const MAX_KEYWORDS = 10;
const KEYWORD_MAX_LEN = 24;
const DEC_RE = /^\d{1,24}(\.\d{1,18})?$/;
const PRESET_RE = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/;

const isDec = (v: unknown): v is string => typeof v === 'string' && DEC_RE.test(v);
const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Comma/space separated keywords → lowercase list without blanks and duplicates. */
export function parseKeywords(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[,\s]+/)) {
    const k = raw.trim().toLowerCase().slice(0, KEYWORD_MAX_LEN);
    if (k && !out.includes(k)) out.push(k);
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}

/** Keeps only well-formed fields (settings come from storage or the API as untyped JSON). */
export function sanitizeFilters(input: unknown): PulseFilterState {
  if (typeof input !== 'object' || input === null) return {};
  const f = input as Record<string, unknown>;
  const out: PulseFilterState = {};
  for (const k of ['minAgeMin', 'maxAgeMin', 'minHolders', 'maxSnipers'] as const)
    if (isCount(f[k])) out[k] = f[k];
  for (const k of [
    'minMcap',
    'maxMcap',
    'minVolume',
    'maxVolume',
    'maxTop10Pct',
    'maxCreatorPct',
  ] as const)
    if (isDec(f[k])) out[k] = f[k];
  if (typeof f.hasSocials === 'boolean') out.hasSocials = f.hasSocials;
  if (f.imageOnly === true) out.imageOnly = true;
  for (const k of ['include', 'exclude'] as const) {
    const v = f[k];
    if (Array.isArray(v)) {
      const list = parseKeywords(v.filter((x): x is string => typeof x === 'string').join(','));
      if (list.length) out[k] = list;
    }
  }
  return out;
}

export function sanitizePreset(v: unknown, fallback = DEFAULT_COLUMN_PRESET): string {
  return typeof v === 'string' && PRESET_RE.test(v) && isBuyPreset(v) ? v : fallback;
}

/** Per-column configs from `TerminalSettings.pulseFilters` (missing or malformed → defaults). */
export function columnsFromSettings(
  raw: Record<string, unknown> | null | undefined,
  defaultPreset = DEFAULT_COLUMN_PRESET,
): Record<PulseColumn, ColumnConfig> {
  const out = {} as Record<PulseColumn, ColumnConfig>;
  for (const col of PULSE_COLUMNS) {
    const c = raw?.[col];
    const obj = typeof c === 'object' && c !== null ? (c as Record<string, unknown>) : {};
    out[col] = {
      filters: sanitizeFilters(obj.filters),
      preset: sanitizePreset(obj.preset, defaultPreset),
    };
  }
  return out;
}

export function columnsToSettings(
  cols: Record<PulseColumn, ColumnConfig>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const col of PULSE_COLUMNS)
    out[col] = { filters: cols[col].filters, preset: cols[col].preset };
  return out;
}

/** The part the API understands (`GET /pulse` query, 02 §3). */
export function serverFilters(f: PulseFilterState): PulseFilters {
  const out: PulseFilters = {};
  if (f.minMcap) out.minMcap = f.minMcap;
  if (f.maxMcap) out.maxMcap = f.maxMcap;
  if (f.minHolders !== undefined) out.minHolders = f.minHolders;
  if (f.maxCreatorPct) out.maxCreatorPct = f.maxCreatorPct;
  if (f.hasSocials !== undefined) out.hasSocials = f.hasSocials;
  return out;
}

export function activeFilterCount(f: PulseFilterState): number {
  return Object.values(f).filter((v) => v !== undefined && !(Array.isArray(v) && v.length === 0))
    .length;
}

const hasAnySocial = (t: TokenWithStats) =>
  Boolean(t.socials.x || t.socials.telegram || t.socials.website);

/** Whether a token passes the column filter at time `now` (ms). */
export function matchesFilter(t: TokenWithStats, f: PulseFilterState, now: number): boolean {
  const s = t.stats;
  const ageMin = Math.floor((now - t.createdAt) / 60_000);
  if (f.minAgeMin !== undefined && ageMin < f.minAgeMin) return false;
  if (f.maxAgeMin !== undefined && ageMin > f.maxAgeMin) return false;
  if (f.minMcap && compareDec(s.mcapQuote, f.minMcap) < 0) return false;
  if (f.maxMcap && compareDec(s.mcapQuote, f.maxMcap) > 0) return false;
  if (f.minVolume && compareDec(s.volumeQuote.h24, f.minVolume) < 0) return false;
  if (f.maxVolume && compareDec(s.volumeQuote.h24, f.maxVolume) > 0) return false;
  if (f.minHolders !== undefined && s.holders < f.minHolders) return false;
  if (f.maxTop10Pct && compareDec(s.risk.top10Pct, f.maxTop10Pct) > 0) return false;
  if (f.maxCreatorPct && compareDec(s.risk.creatorPct, f.maxCreatorPct) > 0) return false;
  if (f.maxSnipers !== undefined && s.risk.snipers > f.maxSnipers) return false;
  if (f.hasSocials !== undefined && f.hasSocials !== hasAnySocial(t)) return false;
  if (f.imageOnly && !t.image) return false;
  if (f.include?.length || f.exclude?.length) {
    const hay = `${t.symbol} ${t.name}`.toLowerCase();
    if (f.include?.length && !f.include.some((k) => hay.includes(k))) return false;
    if (f.exclude?.some((k) => hay.includes(k))) return false;
  }
  return true;
}

/** Order of a column: New by age, Final Stretch by curve progress, Migrated by graduation time. */
export function compareInColumn(col: PulseColumn, a: TokenWithStats, b: TokenWithStats): number {
  if (col === 'stretch') {
    const pa = a.stats.curve?.progressBps ?? 0;
    const pb = b.stats.curve?.progressBps ?? 0;
    return pb - pa || b.createdAt - a.createdAt;
  }
  if (col === 'migrated') {
    const ga = a.stats.curve?.graduatedAt ?? a.createdAt;
    const gb = b.stats.curve?.graduatedAt ?? b.createdAt;
    return gb - ga;
  }
  return b.createdAt - a.createdAt;
}
