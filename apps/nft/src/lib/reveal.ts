/**
 * "Reveal later" (P15 §4 step 4): the wizard publishes the item folder with the rest of the
 * collection but deploys with an empty base URI and the placeholder. The published base URI is
 * public and immutable, so it is kept in this browser for the creator's Reveal button; the
 * creator can also paste any other https/ipfs folder.
 */
import { CHAIN } from '@degen/config';

const key = (collection: string) => `${CHAIN.codename}:nft:reveal:${collection}`;

export function savePendingReveal(collection: string, baseUri: string): void {
  try {
    localStorage.setItem(key(collection), baseUri);
  } catch {
    /* storage disabled (private mode): the creator pastes the URI instead */
  }
}

export function pendingReveal(collection: string): string | null {
  try {
    return localStorage.getItem(key(collection));
  } catch {
    return null;
  }
}

export function clearPendingReveal(collection: string): void {
  try {
    localStorage.removeItem(key(collection));
  } catch {
    /* nothing to clear */
  }
}

/** A base URI the chain accepts (01 §10): https or ipfs with a host, ≤ 512 bytes, ends with `/`. */
export function baseUriIssue(v: string): string | null {
  const s = v.trim();
  if (!s) return 'Enter the metadata folder URI';
  if (new TextEncoder().encode(s).length > 512) return 'At most 512 bytes';
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return 'Not a URL';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'ipfs:') return 'Use an https:// or ipfs:// URI';
  if (!u.host) return 'The URI needs a host (ipfs://<cid>/)';
  if (u.username || u.password) return 'No credentials in the URI';
  if (!s.endsWith('/')) return 'The folder URI must end with "/"';
  return null;
}
