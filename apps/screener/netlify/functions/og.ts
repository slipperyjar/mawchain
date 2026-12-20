/**
 * OG image of a token page (P12 §5): `GET /og/:ta.png` → 1200×630 PNG rendered with satori from
 * the indexer data (symbol, price, 24h change, mcap, liquidity, 1h-candle mini chart).
 * Falls back to the brand card on any upstream error. UNVERIFIED on Netlify until the first deploy.
 */
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Config } from '@netlify/functions';
import { getNetwork, parseEnv } from '@degen/sdk/config';
import { DegenApi } from '@degen/sdk/api';
import { ApiError } from '@degen/sdk/errors';
import { loadOgFonts, renderOg } from '@degen/ui/og';
import { ogInputFor, parseOgPath } from '../../src/seo/card';

const PROBE = 'chivo-mono-latin-400-normal.woff';

/**
 * Where `included_files` put the fonts: Netlify keeps repo-relative paths under the function root
 * (cwd); in local `netlify dev` cwd is the base directory. `OG_FONTS_DIR` overrides both.
 */
export function fontsDir(cwd = process.cwd(), override = process.env.OG_FONTS_DIR): URL {
  const candidates = [
    override,
    `${cwd}/packages/ui/fonts/`,
    `${cwd}/../../packages/ui/fonts/`,
    `${cwd}/node_modules/@degen/ui/fonts/`,
  ].filter((d): d is string => !!d);
  for (const d of candidates) {
    const dir = d.endsWith('/') ? d : `${d}/`;
    if (existsSync(`${dir}${PROBE}`)) return pathToFileURL(dir);
  }
  return new URL('../../../../packages/ui/fonts/', import.meta.url);
}

function api(): DegenApi {
  const env = parseEnv(process.env.DEGEN_ENV) ?? 'testnet';
  return new DegenApi({
    network: getNetwork(env),
    credentials: 'omit',
    timeoutMs: 4_000,
    retries: 0,
  });
}

export default async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  const ta = parseOgPath(url.pathname);
  if (!ta) return new Response('Not found', { status: 404 });
  try {
    const client = api();
    const [token, candles] = await Promise.all([
      client.token(ta),
      client.candles(ta, { tf: '1h' }).catch(() => []),
    ]);
    const png = await renderOg(ogInputFor(token, candles), await loadOgFonts(fontsDir()));
    return new Response(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }), {
      headers: {
        'content-type': 'image/png',
        'cache-control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
      },
    });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404)
      return new Response('Not found', { status: 404 });
    return Response.redirect(new URL('/og-default.png', url).toString(), 302);
  }
};

export const config: Config = { path: ['/og/:ta'] };
