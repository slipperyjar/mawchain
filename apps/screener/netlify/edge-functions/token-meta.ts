/**
 * `<meta>` for token pages (P12 §5): crawlers of X, Telegram and Discord do not run JS, so the edge
 * puts the token title, description and `/og/:ta.png` into the SPA shell of `/t/:ta`. Any upstream
 * problem returns the shell unchanged. UNVERIFIED on Netlify until the first deploy.
 */
import type { Config, Context } from '@netlify/edge-functions';
import { getNetwork, parseEnv } from '@degen/sdk/config';
import { DegenApi } from '@degen/sdk/api';
import { injectMeta, parseTokenPath, tokenMeta } from '../../src/seo/card.ts';

declare const Netlify: { env: { get(name: string): string | undefined } };

export default async (req: Request, context: Context): Promise<Response> => {
  const res = await context.next();
  const url = new URL(req.url);
  const ta = parseTokenPath(url.pathname);
  if (!ta || !(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  try {
    const env = parseEnv(Netlify.env.get('DEGEN_ENV')) ?? 'testnet';
    const api = new DegenApi({
      network: getNetwork(env),
      credentials: 'omit',
      timeoutMs: 1_500,
      retries: 0,
    });
    const token = await api.token(ta);
    const html = injectMeta(await res.text(), tokenMeta(token, url.origin));
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.set('cache-control', 'public, max-age=60');
    return new Response(html, { status: res.status, headers });
  } catch {
    return res;
  }
};

export const config: Config = { path: '/t/*' };
