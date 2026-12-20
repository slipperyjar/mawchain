/**
 * Token profile rules (P12 §4): a 1500×500 banner and up to 6 https links, edited by the creator or
 * the metadata admin. The API re-checks everything (02 §3); these checks give instant feedback and
 * keep displayed text clean (labels and URLs are user input).
 */
import { cleanText, safeHttpUrl, urlHost } from '@degen/ui';
import type { TokenProfile } from '@degen/types';

export const MAX_PROFILE_LINKS = 6;
export const MAX_LINK_LABEL = 32;
export const MAX_LINK_URL = 256;
export const BANNER_SIZE = { width: 1500, height: 500 } as const;
export const BANNER_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
/** 02 §7: 2 MB, gif up to 4 MB */
export function bannerMaxBytes(type: string): number {
  return type === 'image/gif' ? 4 * 1024 * 1024 : 2 * 1024 * 1024;
}

const URL_RE = /^https:\/\/[\x21-\x7e]+$/;

export interface LinkDraft {
  label: string;
  url: string;
}

export interface LinkCheck {
  links: TokenProfile['links'];
  /** per draft row: an error or null */
  errors: Array<string | null>;
  ok: boolean;
}

/** Validates editor rows: blank rows are dropped, labels default to the host. */
export function checkLinks(drafts: readonly LinkDraft[]): LinkCheck {
  const links: TokenProfile['links'] = [];
  const errors: Array<string | null> = [];
  for (const d of drafts) {
    const url = d.url.trim();
    const label = cleanText(d.label, MAX_LINK_LABEL);
    if (!url && !label) {
      errors.push(null);
      continue;
    }
    if (!url) {
      errors.push('Add a URL');
      continue;
    }
    if (url.length > MAX_LINK_URL) {
      errors.push(`URL is longer than ${MAX_LINK_URL} characters`);
      continue;
    }
    if (!URL_RE.test(url) || !safeHttpUrl(url)) {
      errors.push('Use a full https:// link');
      continue;
    }
    errors.push(null);
    links.push({ label: label || urlHost(url) || 'Link', url });
  }
  if (links.length > MAX_PROFILE_LINKS) {
    for (let i = 0, kept = 0; i < errors.length; i++) {
      if (errors[i] !== null) continue;
      const d = drafts[i];
      if (!d || (!d.url.trim() && !d.label.trim())) continue;
      kept++;
      if (kept > MAX_PROFILE_LINKS) errors[i] = `Up to ${MAX_PROFILE_LINKS} links`;
    }
  }
  return {
    links: links.slice(0, MAX_PROFILE_LINKS),
    errors,
    ok: errors.every((e) => e === null) && links.length <= MAX_PROFILE_LINKS,
  };
}

/** Links safe to render: https only, clean labels, at most 6. */
export function displayLinks(p: TokenProfile | null | undefined): TokenProfile['links'] {
  if (!p) return [];
  const out: TokenProfile['links'] = [];
  for (const l of p.links) {
    const url = safeHttpUrl(l.url);
    if (!url) continue;
    out.push({ label: cleanText(l.label, MAX_LINK_LABEL) || urlHost(url) || 'Link', url });
    if (out.length >= MAX_PROFILE_LINKS) break;
  }
  return out;
}

/** Who may edit: the creator or the metadata admin (an empty admin means renounced). */
export function canEditProfile(
  address: string | null | undefined,
  creator: string | null | undefined,
  metadataAdmin: string | null | undefined,
): boolean {
  if (!address) return false;
  return address === creator || (!!metadataAdmin && address === metadataAdmin);
}
