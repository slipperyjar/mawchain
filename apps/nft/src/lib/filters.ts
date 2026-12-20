/**
 * Collection page state in the URL (P15 §2): tab, trait filters, listed only, price range, sort,
 * view and card size. Trait pairs are `type:value` with both parts URI-encoded and joined by
 * commas, so any untrusted trait text round-trips without breaking the separators.
 */
import type { NftItemSort } from '@degen/sdk';

export type TraitSelection = Record<string, string[]>;
export const COLLECTION_TABS = ['items', 'activity', 'analytics', 'offers', 'mint'] as const;
export type CollectionTab = (typeof COLLECTION_TABS)[number];
export const ITEM_SORTS = ['price_asc', 'price_desc', 'rarity', 'recent', 'id'] as const;
export type ItemView = 'grid' | 'table';
export type CardSize = 'm' | 'l';

export interface CollectionSearch {
  tab?: CollectionTab;
  traits?: string;
  listed?: 1;
  sort?: NftItemSort;
  /** price range in display DEGEN, e.g. "1.5" */
  min?: string;
  max?: string;
  view?: ItemView;
  size?: CardSize;
}

const MAX_TYPES = 20;
const MAX_VALUES = 50;
const PRICE = /^\d{1,12}(\.\d{1,6})?$/;

/** `{Fur: [Mud, Dust]}` → `"Fur:Dust,Fur:Mud"` (sorted, deduplicated); empty → undefined. */
export function serializeTraits(sel: TraitSelection): string | undefined {
  const pairs: string[] = [];
  for (const type of Object.keys(sel).sort()) {
    for (const value of [...new Set(sel[type] ?? [])].sort())
      pairs.push(`${encodeURIComponent(type)}:${encodeURIComponent(value)}`);
  }
  return pairs.length ? pairs.join(',') : undefined;
}

/** Inverse of serializeTraits; garbage pairs are dropped, limits match the API (20 × 50). */
export function parseTraits(raw: unknown): TraitSelection {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 8000) return {};
  const out: TraitSelection = {};
  for (const pair of raw.split(',')) {
    const i = pair.indexOf(':');
    if (i <= 0) continue;
    let type: string;
    let value: string;
    try {
      type = decodeURIComponent(pair.slice(0, i));
      value = decodeURIComponent(pair.slice(i + 1));
    } catch {
      continue;
    }
    if (!type || !value) continue;
    const list = out[type] ?? [];
    if (!out[type] && Object.keys(out).length >= MAX_TYPES) continue;
    if (list.length >= MAX_VALUES || list.includes(value)) continue;
    out[type] = [...list, value];
  }
  return out;
}

export function toggleTrait(sel: TraitSelection, type: string, value: string): TraitSelection {
  const cur = sel[type] ?? [];
  const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
  const out: TraitSelection = {};
  for (const [k, v] of Object.entries(sel)) if (k !== type) out[k] = v;
  if (next.length) out[type] = next;
  return out;
}

export function countSelected(sel: TraitSelection): number {
  return Object.values(sel).reduce((n, v) => n + v.length, 0);
}

/** validateSearch of `/c/$addr`: unknown or malformed values are dropped, never thrown. */
export function parseCollectionSearch(s: Record<string, unknown>): CollectionSearch {
  const out: CollectionSearch = {};
  if (typeof s.tab === 'string' && (COLLECTION_TABS as readonly string[]).includes(s.tab))
    out.tab = s.tab as CollectionTab;
  const traits = serializeTraits(parseTraits(s.traits));
  if (traits) out.traits = traits;
  if (s.listed === 1 || s.listed === '1') out.listed = 1;
  if (typeof s.sort === 'string' && (ITEM_SORTS as readonly string[]).includes(s.sort))
    out.sort = s.sort as NftItemSort;
  const min = typeof s.min === 'number' ? String(s.min) : s.min;
  const max = typeof s.max === 'number' ? String(s.max) : s.max;
  if (typeof min === 'string' && PRICE.test(min)) out.min = min;
  if (typeof max === 'string' && PRICE.test(max)) out.max = max;
  if (s.view === 'table') out.view = 'table';
  if (s.size === 'l') out.size = 'l';
  return out;
}

/** A price range filters listed items only (an unlisted item has no price to compare). */
export function inPriceRange(
  price: bigint | null,
  min: bigint | null,
  max: bigint | null,
): boolean {
  if (min === null && max === null) return true;
  if (price === null) return false;
  if (min !== null && price < min) return false;
  if (max !== null && price > max) return false;
  return true;
}
