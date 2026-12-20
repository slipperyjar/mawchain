/**
 * Netlify Edge Function: per-page link previews for the SPA (P09 §1). Crawlers do not run
 * JavaScript, so for `/tx/…`, `/address/…` and `/token/…` the OG block of `index.html` is replaced
 * with the entity's title and its card image (`/og/{kind}/{id}.png`). Runs on Deno: it imports only
 * the dependency-free `src/lib/og.ts`. UNVERIFIED on Netlify until the first deploy.
 */
import { injectMeta, pageMeta, pageTarget, readSiteName } from '../../src/lib/og.ts';

interface EdgeContext {
  next: () => Promise<Response>;
}

export default async function ogMeta(request: Request, context: EdgeContext): Promise<Response> {
  const res = await context.next();
  const url = new URL(request.url);
  const target = pageTarget(url.pathname);
  if (!target || !(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  const html = await res.text();
  const out = injectMeta(html, pageMeta(target, readSiteName(html)), url.origin, url.href);
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(out, { status: res.status, headers });
}

export const config = {
  path: ['/tx/*', '/address/*', '/token/*'],
};
