/**
 * Local format detection for the search box (P09 §1): what a typed value is before any request.
 *
 * - 64 hex (optionally `0x`) → tx hash;
 * - a positive integer (optionally `#`) → block height;
 * - `maw1…` of 20 bytes → address; of 32 bytes → TA or collection (resolved by the API search);
 * - an emoji address (02 §8.1) → its address; emoji that do not form one → free text;
 * - `mawvaloper1…` → validator;
 * - a value ending in the TLD (`anon.degen`) → name;
 * - anything else → free text (token symbol or name, through `GET /v1/search`).
 */
import {
  addressKind,
  fromEmojiAddress,
  looksLikeEmojiAddress,
  normalizeName,
  TLD,
} from '@degen/sdk';

export type SearchTarget =
  | { kind: 'tx'; hash: string }
  | { kind: 'block'; height: number }
  | { kind: 'address'; address: string }
  | { kind: 'ta'; address: string }
  | { kind: 'validator'; operator: string }
  | { kind: 'name'; name: string }
  | { kind: 'text'; q: string };

const HASH = /^(?:0x)?([0-9a-fA-F]{64})$/;
const HEIGHT = /^#?(\d{1,15})$/;

export function detectQuery(raw: string): SearchTarget | null {
  const q = raw.trim();
  if (!q) return null;
  const hash = HASH.exec(q);
  if (hash?.[1]) return { kind: 'tx', hash: hash[1].toUpperCase() };
  const height = HEIGHT.exec(q);
  if (height) {
    const n = Number(height[1]);
    return n > 0 && Number.isSafeInteger(n) ? { kind: 'block', height: n } : { kind: 'text', q };
  }
  if (looksLikeEmojiAddress(q)) {
    try {
      return { kind: 'address', address: fromEmojiAddress(q) };
    } catch {
      return { kind: 'text', q };
    }
  }
  const lower = q.toLowerCase();
  const kind = addressKind(lower);
  if (kind === 'account') return { kind: 'address', address: lower };
  if (kind === 'ta') return { kind: 'ta', address: lower };
  if (kind === 'valoper') return { kind: 'validator', operator: lower };
  if (lower.endsWith(TLD)) {
    const name = normalizeName(lower);
    return name ? { kind: 'name', name } : { kind: 'text', q };
  }
  return { kind: 'text', q };
}

/** In-app path of a detected target; null for free text (the results list decides). */
export function pathFor(t: SearchTarget): string | null {
  switch (t.kind) {
    case 'tx':
      return `/tx/${t.hash}`;
    case 'block':
      return `/block/${t.height}`;
    case 'address':
      return `/address/${t.address}`;
    case 'ta':
      return `/token/${t.address}`;
    case 'validator':
      return `/validator/${t.operator}`;
    case 'name':
      return `/name/${t.name}`;
    case 'text':
      return null;
  }
}

/** In-app path of an API search result (02 §3 `SearchResult`). */
export function resultPath(r: { kind: string; id: string }): string {
  const id = encodeURIComponent(r.id);
  switch (r.kind) {
    case 'token':
      return `/token/${id}`;
    case 'address':
      return `/address/${id}`;
    case 'tx':
      return `/tx/${id}`;
    case 'block':
      return `/block/${id}`;
    case 'name':
      return `/name/${id}`;
    case 'collection':
      return `/collection/${id}`;
    case 'pool':
      return `/pool/${id}`;
    default:
      return `/search?q=${id}`;
  }
}
