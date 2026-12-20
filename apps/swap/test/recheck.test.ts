import { describe, expect, it } from 'vitest';
import { DENOM } from '@degen/config';
import { deriveTA, math } from '@degen/sdk';
import type { CurveSnapshot, PoolSnapshot, RouterParams } from '@degen/sdk';
import { minWithSlippage } from '@degen/sdk';
import { recheckQuote, type RecheckSource } from '../src/lib/recheck.ts';

const TA = deriveTA(new Uint8Array(20).fill(3), new Uint8Array(32).fill(9));
const TOKEN = `t/${TA}`;
const OTHER = `t/${deriveTA(new Uint8Array(20).fill(4), new Uint8Array(32).fill(5))}`;
const PARAMS: RouterParams = {
  curve: math.curve.DEFAULT_CURVE_PARAMS,
  protocolShareBps: 1667,
  maxHops: 3,
};

function source(pools: PoolSnapshot[], curve: CurveSnapshot | null): RecheckSource {
  return {
    getPool: async (id) => pools.find((p) => p.id === id) ?? null,
    getCurve: async () => curve,
    params: async () => PARAMS,
  };
}

const freshCurve = (): CurveSnapshot => ({
  ta: TA,
  ...math.curve.newCurveState(math.curve.DEFAULT_CURVE_PARAMS),
  initialRealToken: String(math.curve.DEFAULT_CURVE_PARAMS.initialRealToken),
  complete: false,
});

const pool = (
  id: number,
  denom0: string,
  denom1: string,
  r0: bigint,
  r1: bigint,
): PoolSnapshot => ({
  id,
  denom0,
  denom1,
  reserve0: r0.toString(),
  reserve1: r1.toString(),
  feeBps: 30,
});

describe('pre-sign re-check: curve', () => {
  const curve = freshCurve();
  const buyIn = 100_000_000n;
  const buy = math.curve.quoteBuy(curve, buyIn, PARAMS.curve);
  const quote = {
    venue: 'curve' as const,
    side: 'exactIn' as const,
    denomIn: DENOM.base,
    denomOut: TOKEN,
    amountIn: buyIn.toString(),
    expectedOut: buy.tokensOut,
    minOut: minWithSlippage(buy.tokensOut, 100),
    maxIn: buyIn.toString(),
    route: [],
  };

  it('passes on unchanged state', async () => {
    const r = await recheckQuote(source([], curve), quote);
    expect(r).toEqual({ ok: true, expectedOut: buy.tokensOut, amountIn: buy.quoteSpent });
  });

  it('flags a curve that moved past the slippage', async () => {
    // Someone bought a lot first: the same DEGEN now buys far fewer tokens.
    const moved = math.curve.quoteBuy(curve, 5_000_000_000n, PARAMS.curve).state;
    const r = await recheckQuote(source([], { ...curve, ...moved }), quote);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('moved');
  });

  it('reports a graduated coin', async () => {
    const r = await recheckQuote(source([], { ...curve, complete: true }), quote);
    expect(r).toMatchObject({ ok: false, reason: 'graduated' });
    const gone = await recheckQuote(source([], null), quote);
    expect(gone).toMatchObject({ ok: false, reason: 'graduated' });
  });
});

describe('pre-sign re-check: AMM', () => {
  // Two pools, route TOKEN -> udegen -> OTHER. `t/...` sorts before `udegen`, so denom0 is the
  // token side of both pools (chain order, 01 §7).
  const a = [TOKEN, DENOM.base] as const;
  const b = [OTHER, DENOM.base] as const;
  const r = 10_000_000_000n;
  const pools = [pool(1, a[0], a[1], r, r * 2n), pool(2, b[0], b[1], r * 3n, r)];
  const hopsFor = (ps: PoolSnapshot[]) => {
    const h1 = ps[0]!;
    const h2 = ps[1]!;
    return [
      {
        reserveIn: h1.denom0 === TOKEN ? h1.reserve0 : h1.reserve1,
        reserveOut: h1.denom0 === TOKEN ? h1.reserve1 : h1.reserve0,
        feeBps: 30,
      },
      {
        reserveIn: h2.denom0 === DENOM.base ? h2.reserve0 : h2.reserve1,
        reserveOut: h2.denom0 === DENOM.base ? h2.reserve1 : h2.reserve0,
        feeBps: 30,
      },
    ];
  };
  const amountIn = 50_000_000n;
  const q = math.amm.quoteRouteExactIn(hopsFor(pools), amountIn, PARAMS.protocolShareBps);
  const quote = {
    venue: 'amm' as const,
    side: 'exactIn' as const,
    denomIn: TOKEN,
    denomOut: OTHER,
    amountIn: amountIn.toString(),
    expectedOut: q.amountOut,
    minOut: minWithSlippage(q.amountOut, 50),
    maxIn: amountIn.toString(),
    route: [
      {
        venue: 'amm' as const,
        poolId: 1,
        denomIn: TOKEN,
        denomOut: DENOM.base,
        amountIn: '0',
        amountOut: '0',
        feeBps: 30,
      },
      {
        venue: 'amm' as const,
        poolId: 2,
        denomIn: DENOM.base,
        denomOut: OTHER,
        amountIn: '0',
        amountOut: '0',
        feeBps: 30,
      },
    ],
  };

  it('recomputes a multihop route bit-exact', async () => {
    const res = await recheckQuote(source(pools, null), quote);
    expect([...a].sort()).toEqual([...a]);
    expect([...b].sort()).toEqual([...b]);
    expect(res).toEqual({ ok: true, expectedOut: q.amountOut, amountIn: amountIn.toString() });
  });

  it('flags reserves that moved beyond the slippage', async () => {
    // The OTHER reserve halved (someone bought it out): the output drops by about half.
    const drained = [pools[0]!, pool(2, b[0], b[1], (r * 3n) / 2n, r)];
    const res = await recheckQuote(source(drained, null), quote);
    expect(res).toMatchObject({ ok: false, reason: 'moved' });
  });

  it('reports a missing pool as a broken route', async () => {
    const res = await recheckQuote(source([pools[0]!], null), quote);
    expect(res).toMatchObject({ ok: false, reason: 'route' });
  });

  it('checks exact-out against max in', async () => {
    const out = 1_000_000n;
    const eo = math.amm.quoteRouteExactOut(hopsFor(pools), out, PARAMS.protocolShareBps);
    const exactOut = {
      ...quote,
      side: 'exactOut' as const,
      expectedOut: out.toString(),
      amountIn: eo.amountIn,
      maxIn: eo.amountIn,
      minOut: out.toString(),
    };
    expect(await recheckQuote(source(pools, null), exactOut)).toMatchObject({ ok: true });
    const pricier = [pool(1, a[0], a[1], r, r), pools[1]!];
    expect(await recheckQuote(source(pricier, null), exactOut)).toMatchObject({
      ok: false,
      reason: 'moved',
    });
  });
});
