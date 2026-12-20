/**
 * OG card images for Scan (P09 §1): `/og/{tx|address|token}/{id}.png`, 1200×630, rendered with
 * `renderOg` of `@degen/ui/og` (satori → resvg) from indexer data. Runs in a Netlify Function
 * (Node); `netlify/functions/og.ts` wires it up.
 *
 * Amounts are integer base units formatted by the SDK (no float); every string from the indexer is
 * untrusted and cleaned. When the entity is missing or the API fails, a generic card is served with a
 * short cache so a later request gets the real one.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BRAND, DENOM, ENVS, type DegenEnv } from '@degen/config';
import {
  ApiError,
  DegenApi,
  cleanText,
  formatAmount,
  formatCompact,
  formatName,
  formatPrice,
  getNetwork,
} from '@degen/sdk/core';
import type { OgFont, OgInput, OgStat } from '@degen/ui/og';
import { parseOgPath, type OgTarget } from '../../src/lib/og.ts';

export type OgApi = Pick<DegenApi, 'tx' | 'portfolio' | 'walletMeta' | 'token'>;

export interface OgDeps {
  api: OgApi;
  render: (input: OgInput) => Promise<Uint8Array>;
  siteName: string;
}

const short = (id: string, head = 8, tail = 6) =>
  id.length > head + tail + 1 ? `${id.slice(0, head)}…${id.slice(-tail)}` : id;

const degen = (amount: string, maxFrac?: number) =>
  `${formatAmount(amount, DENOM.exponent, maxFrac === undefined ? {} : { maxFrac })} ${DENOM.display}`;

const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);

/** Basis points as a percent with one decimal, integer math: 6425 → "64.2%". */
const bpsPct = (bps: number) => {
  const b = Math.max(0, Math.trunc(bps));
  return `${Math.trunc(b / 100)}.${Math.trunc((b % 100) / 10)}%`;
};

/** A request that found nothing: the generic card, cached briefly. */
export class OgMissing extends Error {}

export async function ogInputFor(t: OgTarget, api: OgApi, siteName: string): Promise<OgInput> {
  if (t.kind === 'tx') {
    const tx = await api.tx(t.id);
    if (!tx) throw new OgMissing('tx not indexed');
    const first = cleanText(tx.msgs[0]?.summary, 90) || 'Transaction';
    const more = tx.msgs.length > 1 ? ` +${tx.msgs.length - 1} more` : '';
    const stats: OgStat[] = [
      { label: 'Block', value: tx.height.toLocaleString('en-US') },
      { label: 'Fee', value: degen(tx.fee) },
      { label: 'Messages', value: String(tx.msgs.length) },
      { label: 'App', value: tx.app ? cleanText(tx.app, 16).toUpperCase() : 'None' },
    ];
    return {
      title: `${first}${more}`,
      subtitle: `Tx ${short(tx.hash)} · ${siteName}`,
      insignia: 'scan',
      tag: tx.code === 0 ? 'SUCCESS' : 'FAILED',
      stats,
      seed: tx.hash,
    };
  }
  if (t.kind === 'address') {
    const [portfolio, meta] = await Promise.all([api.portfolio(t.id), api.walletMeta(t.id)]);
    const name = portfolio.name ? cleanText(formatName(portfolio.name), 40) : null;
    return {
      title: name ?? short(t.id, 12, 6),
      subtitle: name ? `${short(t.id)} · ${siteName}` : `Address · ${siteName}`,
      insignia: 'scan',
      stats: [
        { label: 'Balance', value: degen(portfolio.native, 2) },
        { label: 'Tokens', value: String(portfolio.positions.length) },
        { label: 'Txs', value: meta.txCount.toLocaleString('en-US') },
        { label: 'First seen', value: meta.firstSeen === null ? 'Never' : day(meta.firstSeen) },
      ],
      seed: t.id,
    };
  }
  const token = await api.token(t.id);
  const symbol = cleanText(token.symbol, 16) || '?';
  const curve = token.stats.curve;
  return {
    title: cleanText(token.name, 60) || symbol,
    subtitle: `${symbol} · ${short(t.id)} · ${siteName}`,
    insignia: 'scan',
    tag: token.status === 'curve' ? 'ON CURVE' : token.status === 'graduated' ? 'GRADUATED' : null,
    stats: [
      { label: 'Price', value: `${formatPrice(token.stats.priceQuote)} ${DENOM.display}` },
      { label: 'Market cap', value: `${formatCompact(token.stats.mcapQuote)} ${DENOM.display}` },
      { label: 'Holders', value: token.stats.holders.toLocaleString('en-US') },
      curve && token.status === 'curve'
        ? { label: 'Curve', value: bpsPct(curve.progressBps) }
        : {
            label: 'Liquidity',
            value: `${formatCompact(token.stats.liquidityQuote)} ${DENOM.display}`,
          },
    ],
    seed: t.id,
  };
}

export function fallbackInput(siteName: string): OgInput {
  return {
    title: siteName,
    subtitle: 'Testnet explorer. Test tokens have no value.',
    insignia: 'scan',
    tag: 'TESTNET',
  };
}

const PNG = 'image/png';
const LONG = 'public, max-age=600';
const LONG_CDN = 'public, s-maxage=3600, stale-while-revalidate=86400';
const SHORT = 'public, max-age=60';

/** The function body: path → PNG. Never throws; a render failure is a plain 500. */
export function createOgHandler(deps: OgDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    const target = parseOgPath(new URL(req.url).pathname);
    if (!target) {
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    }
    let input: OgInput;
    let cache = LONG;
    let cdn = LONG_CDN;
    try {
      input = await ogInputFor(target, deps.api, deps.siteName);
    } catch (e) {
      const missing = e instanceof OgMissing || (e instanceof ApiError && e.status === 404);
      if (!missing)
        console.error('og: data failed', target.kind, e instanceof Error ? e.message : e);
      input = fallbackInput(deps.siteName);
      cache = SHORT;
      cdn = SHORT;
    }
    try {
      const png = await deps.render(input);
      return new Response(new Uint8Array(png), {
        status: 200,
        headers: { 'content-type': PNG, 'cache-control': cache, 'netlify-cdn-cache-control': cdn },
      });
    } catch (e) {
      console.error('og: render failed', e instanceof Error ? e.message : e);
      return new Response('Render failed', {
        status: 500,
        headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
      });
    }
  };
}

const FONT_PROBE = 'chivo-mono-latin-400-normal.woff';

/**
 * Where the OG fonts live in the deployed function (UNVERIFIED on Netlify until the first deploy):
 * `OG_FONTS_DIR`, then `included_files` copies next to the function, then the source tree (dev).
 */
export function findFontsDir(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): URL {
  const candidates = [
    env['OG_FONTS_DIR'],
    join(cwd, 'node_modules/@degen/ui/fonts'),
    join(cwd, 'apps/scan/node_modules/@degen/ui/fonts'),
    join(cwd, 'packages/ui/fonts'),
    fileURLToPath(new URL('../../../../packages/ui/fonts', import.meta.url)),
  ].filter((d): d is string => !!d);
  const dir = candidates.find((d) => existsSync(join(d, FONT_PROBE)));
  if (!dir) throw new Error(`OG fonts not found; looked in: ${candidates.join(', ')}`);
  return pathToFileURL(`${dir}/`);
}

export function networkEnv(raw: string | undefined): DegenEnv {
  const v = raw?.trim() || 'testnet';
  if (!(ENVS as readonly string[]).includes(v)) {
    throw new Error(`DEGEN_ENV="${v}" is not one of ${ENVS.join(', ')}`);
  }
  return v as DegenEnv;
}

/** Production wiring: the indexer API of `DEGEN_ENV` and the real renderer. */
export function defaultDeps(env: NodeJS.ProcessEnv = process.env): OgDeps {
  const network = getNetwork(networkEnv(env['DEGEN_ENV']));
  let fonts: Promise<OgFont[]> | null = null;
  return {
    api: new DegenApi({ network, timeoutMs: 4_000, retries: 0 }),
    siteName: `${BRAND.short} Scan`,
    render: async (input) => {
      const og = await import('@degen/ui/og');
      fonts ??= og.loadOgFonts(findFontsDir(env));
      return og.renderOg(input, await fonts);
    },
  };
}
