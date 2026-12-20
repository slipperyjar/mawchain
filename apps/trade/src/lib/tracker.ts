/**
 * Tracked wallets (P13 §4): labels, tracker palette colours (`--tag-1..8`, 03 §2) and the JSON
 * import/export format. Synced through `/v1/me/tracked-wallets` (02 §3) with a session, kept in
 * localStorage without one. Labels are untrusted text: cleaned of control, bidi and zero-width
 * characters and cut to 24 characters, like the API does.
 */
import { isAddress } from '@degen/sdk/address';
import { cleanText } from '@degen/sdk';
import type { Address, TrackedWallet } from '@degen/types';
import { TAG_COLORS } from '@degen/ui';

export const TRACKED_MAX = 100;
export const LABEL_MAX = 24;
export const EXPORT_VERSION = 1;

/** Tracker palette index 1..8 of a colour; unknown colours get a stable index from the address. */
export function tagOf(w: Pick<TrackedWallet, 'address' | 'color'>): number {
  const i = TAG_COLORS.findIndex((c) => c.toLowerCase() === w.color.toLowerCase());
  if (i >= 0) return i + 1;
  let h = 0;
  for (let k = 0; k < w.address.length; k++) h = (h * 31 + w.address.charCodeAt(k)) >>> 0;
  return (h % TAG_COLORS.length) + 1;
}

export function colorOfTag(tag: number): string {
  return TAG_COLORS[(Math.max(1, Math.trunc(tag)) - 1) % TAG_COLORS.length] ?? TAG_COLORS[0];
}

/** The next palette colour not used yet (cycles when all 8 are taken). */
export function nextColor(list: readonly TrackedWallet[]): string {
  const used = new Set(list.map((w) => tagOf(w)));
  for (let t = 1; t <= TAG_COLORS.length; t++) if (!used.has(t)) return colorOfTag(t);
  return colorOfTag((list.length % TAG_COLORS.length) + 1);
}

export function cleanLabel(label: string): string {
  return cleanText(label, LABEL_MAX);
}

export interface ImportResult {
  wallets: TrackedWallet[];
  /** human-readable reasons for skipped entries */
  skipped: string[];
}

/**
 * Parses an export (`{version, wallets}`) or a bare array. Invalid addresses are skipped, labels
 * cleaned, colours mapped to the palette, duplicates (also against `existing`) dropped, the list cut
 * to `TRACKED_MAX` in total.
 */
export function parseImport(text: string, existing: readonly TrackedWallet[] = []): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { wallets: [], skipped: ['Not valid JSON'] };
  }
  const list = Array.isArray(data)
    ? data
    : typeof data === 'object' &&
        data !== null &&
        Array.isArray((data as { wallets?: unknown }).wallets)
      ? (data as { wallets: unknown[] }).wallets
      : null;
  if (!list) return { wallets: [], skipped: ['Expected a list of wallets'] };
  const seen = new Set(existing.map((w) => w.address));
  const wallets: TrackedWallet[] = [];
  const skipped: string[] = [];
  const all = [...existing];
  for (const raw of list) {
    const e = (typeof raw === 'string' ? { address: raw } : raw) as Partial<TrackedWallet> | null;
    const address = typeof e?.address === 'string' ? e.address.trim() : '';
    if (!isAddress(address)) {
      skipped.push(`Not a wallet address: ${cleanText(address, 20) || '(empty)'}`);
      continue;
    }
    if (seen.has(address)) continue;
    if (existing.length + wallets.length >= TRACKED_MAX) {
      skipped.push(`List is full (${TRACKED_MAX} wallets)`);
      break;
    }
    seen.add(address);
    const color =
      typeof e?.color === 'string' &&
      TAG_COLORS.some((c) => c.toLowerCase() === e.color?.toLowerCase())
        ? (TAG_COLORS.find((c) => c.toLowerCase() === e.color?.toLowerCase()) ?? nextColor(all))
        : nextColor(all);
    const w: TrackedWallet = {
      address: address as Address,
      label: cleanLabel(typeof e?.label === 'string' ? e.label : ''),
      color,
    };
    wallets.push(w);
    all.push(w);
  }
  return { wallets, skipped };
}

export function exportJson(list: readonly TrackedWallet[]): string {
  return JSON.stringify({ version: EXPORT_VERSION, wallets: list }, null, 2);
}
