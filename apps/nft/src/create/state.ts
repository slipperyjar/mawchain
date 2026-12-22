/** Launchpad wizard state (P15 §4) and the checks of each step before the creator moves on. */
import { cleanText } from '@degen/ui';
import { accountOf } from '../lib/accounts';
import type { ArtFile } from '../lib/assets';
import { baseUriIssue } from '../lib/reveal';
import type { Attribute, TraitsCsv } from '../lib/traits';
import type { PhaseForm } from './PhaseEditor';

export interface WizardItem {
  file: ArtFile;
  /** from the traits CSV; null = "{collection name} #n" */
  name: string | null;
  attributes: Attribute[];
}

/** The item name that goes into its metadata document. */
export function itemName(collectionName: string, it: WizardItem, n: number): string {
  return it.name ?? `${cleanText(collectionName, 48) || 'Item'} #${n}`;
}

export interface WizardState {
  name: string;
  symbol: string;
  description: string;
  avatar: File | null;
  /** percent as typed, 0–10 with up to 2 decimals */
  royalty: string;
  /** as typed: `maw1…` or an emoji address (02 §8.1); empty = the creator */
  royaltyRecipient: string;
  transferable: boolean;
  adminMint: boolean;
  assetMode: 'upload' | 'uri';
  items: WizardItem[];
  traits: TraitsCsv | null;
  customBaseUri: string;
  customSupply: string;
  phases: PhaseForm[];
  reveal: 'now' | 'later';
  placeholder: File | null;
}

export const STEPS = ['Collection', 'Assets', 'Phases', 'Reveal', 'Launch'] as const;

/** "2.5" → 250 bps; null when not a number in 0–10 with ≤ 2 decimals. */
export function royaltyBps(v: string): number | null {
  const s = v.trim();
  if (!/^\d{1,2}(\.\d{0,2})?$/.test(s)) return null;
  const [i = '0', f = ''] = s.split('.');
  const bps = Number(i) * 100 + Number(f.padEnd(2, '0'));
  return bps <= 1000 ? bps : null;
}

export function collectionIssues(s: WizardState): string[] {
  const out: string[] = [];
  const name = s.name.trim();
  if (name.length < 1 || name.length > 64) out.push('Name must be 1–64 characters');
  if (!/^[A-Z0-9]{1,10}$/.test(s.symbol)) out.push('Symbol: 1–10 capital letters or digits');
  if (s.description.length > 1000) out.push('Description: at most 1000 characters');
  if (royaltyBps(s.royalty) === null) out.push('Royalty must be 0–10%');
  if (s.royaltyRecipient.trim() && !accountOf(s.royaltyRecipient))
    out.push('Royalty recipient must be a wallet address');
  if (s.avatar && s.avatar.size > 2 * 1024 * 1024) out.push('Avatar: at most 2 MB');
  return out;
}

export function supplyOf(s: WizardState): number {
  return s.assetMode === 'upload' ? s.items.length : Number(s.customSupply || '0');
}

export function assetIssues(s: WizardState): string[] {
  const out: string[] = [];
  if (s.assetMode === 'upload') {
    if (s.items.length === 0) out.push('Add the collection art');
    if (s.items.length > 1000) out.push('At most 1,000 items per upload');
  } else {
    const issue =
      s.reveal === 'now'
        ? baseUriIssue(s.customBaseUri)
        : s.customBaseUri
          ? baseUriIssue(s.customBaseUri)
          : null;
    if (issue) out.push(issue);
    const n = Number(s.customSupply);
    if (!Number.isInteger(n) || n < 1 || n > 100_000) out.push('Max supply must be 1–100,000');
  }
  return out;
}

export function revealIssues(s: WizardState): string[] {
  if (s.reveal === 'later' && !s.placeholder)
    return ['Add a placeholder image for the unrevealed items'];
  if (s.placeholder && s.placeholder.size > 2 * 1024 * 1024) return ['Placeholder: at most 2 MB'];
  return [];
}

/** The royalty recipient the chain gets: canonical `maw1…`, or undefined for the creator. */
export function royaltyRecipientOf(s: Pick<WizardState, 'royaltyRecipient'>): string | undefined {
  return s.royaltyRecipient.trim() ? (accountOf(s.royaltyRecipient) ?? undefined) : undefined;
}
