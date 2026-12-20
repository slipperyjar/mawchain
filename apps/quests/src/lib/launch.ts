/**
 * What the page was opened with: `?ref=CODE` (02 §8) and the `?x=` result of the X linking redirect
 * (02 §6). Both are read once at load; then they are removed from the address bar so a reload or a
 * shared link does not repeat them.
 */
import { normalizeRef } from './ref.ts';

export interface LaunchParams {
  ref: string | null;
  x: { result: string; reason: string | null } | null;
}

export function readLaunch(search: string): LaunchParams {
  const q = new URLSearchParams(search);
  const x = q.get('x');
  return {
    ref: normalizeRef(q.get('ref')),
    x: x ? { result: x.slice(0, 32), reason: q.get('reason')?.slice(0, 32) ?? null } : null,
  };
}

/** The URL without the launch params. */
export function cleanUrl(href: string): string {
  const url = new URL(href);
  for (const k of ['ref', 'x', 'reason']) url.searchParams.delete(k);
  url.hash = '';
  return url.toString();
}

/** `/auth/x/start?return=…` of the API (02 §6). */
export function xStartUrl(startUrl: string, back: string): string {
  const url = new URL(startUrl, back);
  url.searchParams.set('return', back);
  return url.toString();
}
