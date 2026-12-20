/**
 * Named filter presets (P12 §1): saved in localStorage, shared through the URL. A preset stores
 * the URL params of `filtersToParams`, so a preset and a shared link are the same thing.
 */
import { cleanText } from '@degen/sdk/core';
import { filtersFromParams, filtersToParams, type Filters } from './filters';
import { readJson, writeJson } from './storage';

export interface FilterPreset {
  name: string;
  params: Record<string, string>;
}

const KEY = 'filter-presets';
const LAST_KEY = 'filters-last';
export const MAX_PRESETS = 12;
export const MAX_PRESET_NAME = 24;

function isParams(v: unknown): v is Record<string, string> {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === 'string')
  );
}

function isPresetList(v: unknown): v is FilterPreset[] {
  return (
    Array.isArray(v) &&
    v.every(
      (p) =>
        typeof p === 'object' &&
        p !== null &&
        typeof (p as FilterPreset).name === 'string' &&
        isParams((p as FilterPreset).params),
    )
  );
}

export function loadPresets(): FilterPreset[] {
  return readJson(KEY, [], isPresetList).slice(0, MAX_PRESETS);
}

/** Adds or replaces a preset by name (case-insensitive); newest first. */
export function savePreset(list: FilterPreset[], name: string, f: Filters): FilterPreset[] {
  const clean = cleanText(name, MAX_PRESET_NAME).trim();
  if (!clean) return list;
  const next = [
    { name: clean, params: filtersToParams(f) },
    ...list.filter((p) => p.name.toLowerCase() !== clean.toLowerCase()),
  ].slice(0, MAX_PRESETS);
  writeJson(KEY, next);
  return next;
}

export function deletePreset(list: FilterPreset[], name: string): FilterPreset[] {
  const next = list.filter((p) => p.name !== name);
  writeJson(KEY, next);
  return next;
}

export function presetFilters(p: FilterPreset): Filters {
  return filtersFromParams(p.params);
}

/** The filters in use last time, applied when a visit has no filter params in the URL. */
export function loadLastFilters(): Filters | null {
  const params = readJson<Record<string, string> | null>(
    LAST_KEY,
    null,
    (v): v is Record<string, string> | null => v === null || isParams(v),
  );
  return params ? filtersFromParams(params) : null;
}

export function saveLastFilters(f: Filters): void {
  writeJson(LAST_KEY, filtersToParams(f));
}
