/**
 * DEMO data for Storybook, the demo page and tests. Synthetic by design (03 §10 allows synthetic data
 * only behind the DEMO badge): never import this from an app.
 */
import { BECH32, CHAIN, DENOM } from '@degen/config';
import type { Candle, CurveState, Holder, SearchResult, TokenWithStats, Trade } from '@degen/types';
import type { DecodedMsg } from '../src/components/tx';
import type { TradeQuote, TradeQuoteRequest } from '../src/components/TradePanel';
import { mulberry32 } from '../src/lib/hash';

const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

export function fakeBech32(seed: number, dataLen = 38): string {
  const r = mulberry32(seed);
  let s = `${BECH32.prefix}1`;
  for (let i = 0; i < dataLen; i++) s += BECH[Math.floor(r() * 32)];
  return s;
}

/** 32-byte TA (58 data chars) ending with the vanity suffix, like real launchpad tokens. */
export function fakeTa(seed: number): string {
  const base = fakeBech32(seed, 58);
  const suffix = CHAIN.taVanitySuffix ?? '';
  return base.slice(0, base.length - suffix.length) + suffix;
}

export const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
export const DEMO_TA = fakeTa(7);
export const DEMO_CREATOR = fakeBech32(11);

export const DEMO_CURVE: CurveState = {
  progressBps: 6425,
  vQuote: '30000000000',
  vToken: '1073000000000000',
  rQuote: '18000000000',
  rToken: '650000000000000',
  complete: false,
  graduatedPoolId: null,
  graduatedAt: null,
  creatorFeesAccrued: '12500000',
};

export const demoToken: TokenWithStats = {
  ta: DEMO_TA,
  denom: `t/${DEMO_TA}`,
  symbol: 'TRNCH',
  name: 'Trench Rat',
  decimals: 6,
  image: null,
  imageSha256: null,
  description: 'Digs at night. Demo token for the UI kit.',
  socials: { x: 'https://x.com/example', website: 'https://example.com' },
  creator: DEMO_CREATOR,
  creatorName: 'sapper',
  origin: 'launchpad',
  originChain: null,
  originAddress: null,
  totalSupply: '1000000000000000',
  createdAt: NOW - 3 * 3600_000 - 12 * 60_000,
  createdHeight: 1_204_331,
  status: 'curve',
  hidden: false,
  verified: false,
  stats: {
    ta: DEMO_TA,
    priceQuote: '0.000004231',
    priceUsdSim: null,
    mcapQuote: '4231.55',
    liquidityQuote: '1820.4',
    holders: 412,
    change: { m5: '2.31', h1: '-3.12', h6: '18.4', h24: '124.6' },
    volumeQuote: { m5: '312.4', h1: '2104.9', h6: '9910.2', h24: '18452.77' },
    txns: {
      m5: { buys: 14, sells: 6 },
      h1: { buys: 120, sells: 88 },
      h6: { buys: 610, sells: 402 },
      h24: { buys: 1402, sells: 977 },
    },
    makers: { m5: 11, h1: 94, h6: 381, h24: 712 },
    curve: DEMO_CURVE,
    topPoolId: null,
    risk: {
      creatorPct: '6.4',
      top10Pct: '31.2',
      snipers: 4,
      snipersPct: '3.1',
      bundlePct: '12.5',
      insidersPct: null,
      creatorSold: false,
    },
    athPriceQuote: '0.0000051',
    updatedAt: NOW,
  },
};

export const GRADUATED_TA = fakeTa(8);

export const graduatedToken: TokenWithStats = {
  ...demoToken,
  ta: GRADUATED_TA,
  denom: `t/${GRADUATED_TA}`,
  symbol: 'MUD',
  name: 'Mud Crawler',
  status: 'graduated',
  verified: true,
  stats: {
    ...demoToken.stats,
    ta: GRADUATED_TA,
    curve: { ...DEMO_CURVE, progressBps: 10000, complete: true },
  },
};

/** Seeded random-walk candles, Dec strings (DEMO). Floats only synthesise chart shapes here — never money. */
export function demoCandles(n = 160, stepMs = 60_000, seed = 3, start = 0.0000021): Candle[] {
  const r = mulberry32(seed);
  let p = start;
  const out: Candle[] = [];
  const t0 = NOW - n * stepMs;
  for (let i = 0; i < n; i++) {
    const o = p;
    const drift = (r() - 0.46) * 0.06;
    const c = Math.max(o * (1 + drift), 1e-9);
    const h = Math.max(o, c) * (1 + r() * 0.02);
    const l = Math.min(o, c) * (1 - r() * 0.02);
    p = c;
    out.push({
      t: t0 + i * stepMs,
      o: o.toFixed(12),
      h: h.toFixed(12),
      l: l.toFixed(12),
      c: c.toFixed(12),
      v: (50 + r() * 400).toFixed(2),
      n: 1 + Math.floor(r() * 20),
    });
  }
  return out;
}

export function demoTrades(n = 40, seed = 5): Trade[] {
  const r = mulberry32(seed);
  const traders = Array.from({ length: 12 }, (_, i) => fakeBech32(100 + i));
  return Array.from({ length: n }, (_, i) => {
    const side = r() > 0.4 ? 'buy' : 'sell';
    const quote = BigInt(Math.floor(1_000_000 + r() * 400_000_000));
    const trader = traders[Math.floor(r() * traders.length)] ?? DEMO_CREATOR;
    const tags: Trade['tags'] =
      trader === traders[0]
        ? ['creator']
        : trader === traders[1]
          ? ['sniper']
          : trader === traders[2]
            ? ['tracked']
            : [];
    return {
      id: `${1_204_900 - i}:0:${i}`,
      height: 1_204_900 - i,
      txHash: fakeBech32(900 + i, 64)
        .slice(6)
        .toUpperCase(),
      ts: NOW - i * 7_000 - Math.floor(r() * 5000),
      ta: DEMO_TA,
      venue: 'curve',
      poolId: null,
      side,
      trader,
      traderName: i % 9 === 0 ? 'anon' : null,
      tokenAmount: (quote * 236_000n).toString(),
      quoteAmount: quote.toString(),
      priceQuote: (0.0000042 + r() * 0.0000002).toFixed(12),
      mcapQuote: (4100 + r() * 300).toFixed(2),
      app: 'pump',
      tags,
    };
  });
}

export const demoHolders: Holder[] = [
  {
    address: fakeBech32(201),
    name: null,
    balance: '350000000000000',
    pct: '35.0',
    tags: ['curve'],
  },
  {
    address: DEMO_CREATOR,
    name: 'sapper',
    balance: '64000000000000',
    pct: '6.4',
    tags: ['creator'],
  },
  { address: fakeBech32(202), name: null, balance: '41000000000000', pct: '4.1', tags: ['sniper'] },
  { address: fakeBech32(203), name: 'anon', balance: '33000000000000', pct: '3.3', tags: [] },
  {
    address: fakeBech32(204),
    name: null,
    balance: '28000000000000',
    pct: '2.8',
    tags: ['bundler'],
  },
  { address: fakeBech32(205), name: null, balance: '21000000000000', pct: '2.1', tags: [] },
  { address: fakeBech32(206), name: null, balance: '17000000000000', pct: '1.7', tags: [] },
  {
    address: fakeBech32(207),
    name: null,
    balance: '12000000000000',
    pct: '1.2',
    tags: ['insider'],
  },
];

export const demoSearchResults: SearchResult[] = [
  { kind: 'token', id: DEMO_TA, label: 'TRNCH · Trench Rat', sub: 'on curve', image: null },
  { kind: 'token', id: GRADUATED_TA, label: 'MUD · Mud Crawler', sub: 'graduated', image: null },
  {
    kind: 'name',
    id: 'sapper',
    label: `sapper.${CHAIN.codename}`,
    sub: DEMO_CREATOR.slice(0, 14),
    image: null,
  },
  { kind: 'address', id: DEMO_CREATOR, label: DEMO_CREATOR, sub: null, image: null },
  { kind: 'block', id: '1204331', label: 'Block 1,204,331', sub: '12 txs', image: null },
];

/** Fake async search for stories/demo (filters the fixtures). */
export async function demoSearch(q: string, signal: AbortSignal): Promise<SearchResult[]> {
  await new Promise((res, rej) => {
    const t = setTimeout(res, 220);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      rej(new DOMException('aborted', 'AbortError'));
    });
  });
  const s = q.toLowerCase();
  return demoSearchResults.filter(
    (r) => r.label.toLowerCase().includes(s) || r.id.toLowerCase().includes(s),
  );
}

export const demoMsgs: DecodedMsg[] = [
  {
    typeUrl: '/degen.launchpad.v1.MsgBuy',
    title: 'Buy on curve',
    risk: 'low',
    fields: [
      { label: 'Token', value: 'TRNCH' },
      { label: 'Pay', value: `25 ${DENOM.display}` },
      { label: 'Min receive', value: '5,812,004 TRNCH' },
    ],
  },
  {
    typeUrl: '/cosmos.authz.v1beta1.MsgGrant',
    title: null,
    risk: 'unknown',
    fields: [{ label: 'Raw', value: '{"grantee":"maw1…"}' }],
  },
];

/**
 * DEMO quote: constant-product estimate on the fixture curve, BigInt only. Real quotes come from the
 * SDK (`math.curve`, P05); this exists so the panel can be exercised in Storybook and the demo page.
 */
export async function demoQuote(req: TradeQuoteRequest): Promise<TradeQuote> {
  await new Promise((res, rej) => {
    const t = setTimeout(res, 300);
    req.signal.addEventListener('abort', () => {
      clearTimeout(t);
      rej(new DOMException('aborted', 'AbortError'));
    });
  });
  const vQ = 30_000_000_000n + 18_000_000_000n;
  const vT = 1_073_000_000_000_000n - 650_000_000_000_000n;
  const amountIn = BigInt(req.amountIn);
  const fee = (amountIn * 100n) / 10_000n; // 1% demo fee
  let out: bigint;
  if (req.side === 'buy') {
    const net = amountIn - fee;
    out = (vT * net) / (vQ + net);
  } else {
    out = (vQ * amountIn) / (vT + amountIn);
  }
  const minOut = (out * BigInt(10_000 - req.slippageBps)) / 10_000n;
  const impact = Number((amountIn * 10_000n) / (req.side === 'buy' ? vQ : vT));
  return {
    amountIn: req.amountIn,
    expectedOut: out.toString(),
    minOut: minOut.toString(),
    priceImpactBps: impact,
    fees: req.side === 'buy' ? fee.toString() : ((out * 100n) / 10_000n).toString(),
    venue: 'curve',
  };
}
