/**
 * What the page was opened with: `?address=` (from `links().faucet(addr)`, 02 §8) and the `?x=`
 * result of the X linking redirect. Both are read once; the X result is then removed from the URL
 * so a reload does not show it again.
 */
import { isAddress } from '@degen/sdk/core';

export interface LaunchParams {
  address: string | null;
  x: { result: string; reason: string | null } | null;
}

export function readLaunchParams(search: string): LaunchParams {
  const q = new URLSearchParams(search);
  const raw = (q.get('address') ?? '').trim().toLowerCase();
  const x = q.get('x');
  return {
    address: raw && isAddress(raw) ? raw : null,
    x: x ? { result: x.slice(0, 32), reason: q.get('reason')?.slice(0, 32) ?? null } : null,
  };
}

/** The page URL without the X result, where the X flow should come back to. */
export function returnUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('x');
  url.searchParams.delete('reason');
  url.hash = '';
  return url.toString();
}

/** `/auth/x/start?return=…` of the API (02 §6). */
export function xStartUrl(startUrl: string, back: string): string {
  const url = new URL(startUrl, back);
  url.searchParams.set('return', back);
  return url.toString();
}
