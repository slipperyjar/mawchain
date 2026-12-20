import { describe, expect, it } from 'vitest';
import { amm, curve } from '../src/math/index.ts';
import { minWithSlippage, maxWithSlippage } from '../src/amount/index.ts';
import { RouteError } from '../src/errors.ts';
import {
  Router,
  type CurveSnapshot,
  type PoolSnapshot,
  type RouterParams,
  type RouterSource,
} from '../src/router.ts';
import { denomFromTA, deriveTA } from '../src/ta.ts';

const SENDER = 'maw1cz5y326xrw6d4r4vuyduf47ujvccv92x5ge9ks';
const ta = (i: number) => deriveTA(SENDER, i.toString(16).padStart(64, '0'));
const [A, B, C, D, E] = [1, 2, 3, 4, 5].map((i) => denomFromTA(ta(i))) as [
  string,
  string,
  string,
  string,
  string,
];
const U = 'udegen';
const sorted = (x: string, y: string) => (x < y ? [x, y] : [y, x]) as [string, string];
function pool(
  id: number,
  x: string,
  y: string,
  rx: bigint,
  ry: bigint,
  feeBps: number,
): PoolSnapshot {
  const [d0, d1] = sorted(x, y);
  return {
    id,
    denom0: d0,
    denom1: d1,
    reserve0: String(d0 === x ? rx : ry),
    reserve1: String(d0 === x ? ry : rx),
    feeBps,
  };
}
const POOLS: PoolSnapshot[] = [
  pool(1, U, A, 1_000_000_000_000n, 5_000_000_000_000n, 30),
  pool(2, U, B, 2_000_000_000_000n, 1_000_000_000_000n, 30),
  pool(3, A, B, 1_000_000n, 1_000_000n, 100), // shallow direct pool: the router should route around it
  pool(4, B, C, 500_000_000_000n, 500_000_000_000n, 30),
  pool(5, C, D, 300_000_000_000n, 900_000_000_000n, 10),
];
const PARAMS: RouterParams = {
  curve: curve.DEFAULT_CURVE_PARAMS,
  protocolShareBps: 2000,
  maxHops: 3,
};
const CURVE_E: CurveSnapshot = {
  ta: ta(5),
  ...curve.newCurveState(PARAMS.curve),
  initialRealToken: String(PARAMS.curve.initialRealToken),
  complete: false,
};

class FakeSource implements RouterSource {
  calls = 0;
  constructor(private readonly curves: Record<string, CurveSnapshot> = { [ta(5)]: CURVE_E }) {}
  async getCurve(t: string) {
    return this.curves[t] ?? null;
  }
  async getPoolsByDenom(denom: string) {
    this.calls++;
    return POOLS.filter((p) => p.denom0 === denom || p.denom1 === denom);
  }
  async getParams() {
    return PARAMS;
  }
}
const hop = (p: PoolSnapshot, denomIn: string) => ({
  reserveIn: p.denom0 === denomIn ? p.reserve0 : p.reserve1,
  reserveOut: p.denom0 === denomIn ? p.reserve1 : p.reserve0,
  feeBps: p.feeBps,
});
const P = (id: number) => POOLS[id - 1] as PoolSnapshot;

describe('Router', () => {
  const router = new Router(new FakeSource());

  it('buys a curve token through x/launchpad, exactly like math.curve', async () => {
    const q = await router.quote({
      denomIn: U,
      denomOut: E,
      amount: 50_000_000n,
      side: 'exactIn',
      slippageBps: 100,
      sender: SENDER,
    });
    const expected = curve.quoteBuy(CURVE_E, 50_000_000n, PARAMS.curve);
    expect(q.venue).toBe('curve');
    expect(q.expectedOut).toBe(expected.tokensOut);
    expect(q.minOut).toBe(minWithSlippage(expected.tokensOut, 100));
    expect(q.msgs).toHaveLength(1);
    expect(q.msgs[0]?.typeUrl).toBe('/degen.launchpad.v1.MsgBuy');
    expect(q.msgs[0]?.value).toMatchObject({
      buyer: SENDER,
      ta: ta(5),
      quoteIn: '50000000',
      minTokensOut: q.minOut,
    });
    expect(q.fees.map((f) => f.kind)).toEqual(['protocol', 'creator']);
    expect(q.completesCurve).toBe(false);
  });

  it('flags a buy that completes the curve with the graduation gas hint', async () => {
    const q = await router.quote({
      denomIn: U,
      denomOut: E,
      amount: 100_000_000_000n,
      side: 'exactIn',
      slippageBps: 0,
    });
    expect(q.completesCurve).toBe(true);
    expect(q.gasHint).toBe('graduation');
    expect(q.expectedOut).toBe(String(PARAMS.curve.initialRealToken));
  });

  it('sells a curve token and quotes exact-out buys on the curve', async () => {
    const bought = curve.quoteBuy(CURVE_E, 1_000_000_000n, PARAMS.curve);
    const after: CurveSnapshot = { ...CURVE_E, ...bought.state };
    const r = new Router(new FakeSource({ [ta(5)]: after }));
    const sell = await r.quote({
      denomIn: E,
      denomOut: U,
      amount: 1_000_000n,
      side: 'exactIn',
      slippageBps: 50,
      sender: SENDER,
    });
    expect(sell.expectedOut).toBe(
      curve.quoteSell(after, 1_000_000n, {
        ...PARAMS.curve,
        initialRealToken: CURVE_E.initialRealToken,
      }).quoteOut,
    );
    expect(sell.msgs[0]?.typeUrl).toBe('/degen.launchpad.v1.MsgSell');
    const buyOut = await r.quote({
      denomIn: U,
      denomOut: E,
      amount: 1_000_000n,
      side: 'exactOut',
      slippageBps: 50,
    });
    expect(BigInt(buyOut.expectedOut)).toBeGreaterThanOrEqual(1_000_000n);
    expect(buyOut.maxIn).toBe(buyOut.amountIn);
  });

  it('refuses token↔token while one side is on its curve', async () => {
    await expect(
      router.quote({ denomIn: A, denomOut: E, amount: 1n, side: 'exactIn', slippageBps: 0 }),
    ).rejects.toMatchObject({ code: 'ON_CURVE' });
  });

  it('picks the 2-hop route through DEGEN over a shallow direct pool', async () => {
    const q = await router.quote({
      denomIn: A,
      denomOut: B,
      amount: 10_000_000n,
      side: 'exactIn',
      slippageBps: 100,
      sender: SENDER,
    });
    const viaU = amm.quoteRouteExactIn([hop(P(1), A), hop(P(2), U)], 10_000_000n, 2000);
    const direct = amm.quoteRouteExactIn([hop(P(3), A)], 10_000_000n, 2000);
    expect(BigInt(viaU.amountOut)).toBeGreaterThan(BigInt(direct.amountOut));
    expect(q.route.map((h) => h.poolId)).toEqual([1, 2]);
    expect(q.expectedOut).toBe(viaU.amountOut);
    expect(q.minOut).toBe(minWithSlippage(viaU.amountOut, 100));
    expect(q.msgs[0]?.typeUrl).toBe('/degen.amm.v1.MsgSwapExactIn');
    expect((q.msgs[0]?.value as { routes: unknown[] }).routes).toEqual([
      { poolId: '1', denomOut: U },
      { poolId: '2', denomOut: B },
    ]);
  });

  it('uses a direct pool when it is the best price', async () => {
    const q = await router.quote({
      denomIn: U,
      denomOut: A,
      amount: 1_000_000n,
      side: 'exactIn',
      slippageBps: 0,
    });
    expect(q.route.map((h) => h.poolId)).toEqual([1]);
    const h1 = hop(P(1), U);
    expect(q.expectedOut).toBe(
      amm.quoteExactIn(h1.reserveIn, h1.reserveOut, 1_000_000n, 30, 2000).amountOut,
    );
    expect(q.fees.map((f) => f.kind)).toEqual(['lp', 'protocol']);
  });

  it('finds a 3-hop route only when nothing shorter exists', async () => {
    const q = await router.quote({
      denomIn: A,
      denomOut: D,
      amount: 1_000_000n,
      side: 'exactIn',
      slippageBps: 0,
    });
    expect(q.route.map((h) => h.poolId)).toEqual([3, 4, 5]);
    const r2 = await router.quote({
      denomIn: A,
      denomOut: C,
      amount: 1_000_000n,
      side: 'exactIn',
      slippageBps: 0,
    });
    expect(r2.route).toHaveLength(2);
  });

  it('quotes exact-out with max-in slippage', async () => {
    const q = await router.quote({
      denomIn: U,
      denomOut: B,
      amount: 1_000_000n,
      side: 'exactOut',
      slippageBps: 300,
      sender: SENDER,
    });
    const r = amm.quoteRouteExactOut([hop(P(2), U)], 1_000_000n, 2000);
    expect(q.amountIn).toBe(r.amountIn);
    expect(q.expectedOut).toBe('1000000');
    expect(q.maxIn).toBe(maxWithSlippage(r.amountIn, 300));
    expect(q.msgs[0]?.typeUrl).toBe('/degen.amm.v1.MsgSwapExactOut');
  });

  it('reports missing routes, dust and bad input', async () => {
    const lonely = denomFromTA(ta(9));
    await expect(
      router.quote({ denomIn: U, denomOut: lonely, amount: 1n, side: 'exactIn', slippageBps: 0 }),
    ).rejects.toMatchObject({ code: 'NO_ROUTE' });
    await expect(
      router.quote({ denomIn: U, denomOut: A, amount: 1n, side: 'exactIn', slippageBps: 0 }),
    ).rejects.toMatchObject({ code: 'AMOUNT_TOO_SMALL' });
    await expect(
      router.quote({
        denomIn: U,
        denomOut: B,
        amount: 10n ** 13n,
        side: 'exactOut',
        slippageBps: 0,
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_LIQUIDITY' });
    await expect(
      router.quote({ denomIn: U, denomOut: U, amount: 1n, side: 'exactIn', slippageBps: 0 }),
    ).rejects.toBeInstanceOf(RouteError);
    await expect(
      router.quote({ denomIn: U, denomOut: A, amount: 0n, side: 'exactIn', slippageBps: 0 }),
    ).rejects.toMatchObject({ code: 'ZERO_AMOUNT' });
    await expect(
      router.quote({ denomIn: U, denomOut: A, amount: 1n, side: 'exactIn', slippageBps: 10_000 }),
    ).rejects.toThrow();
  });

  it('treats a completed curve as an AMM token', async () => {
    const r = new Router(new FakeSource({ [ta(1)]: { ...CURVE_E, ta: ta(1), complete: true } }));
    const q = await r.quote({
      denomIn: U,
      denomOut: A,
      amount: 1_000_000n,
      side: 'exactIn',
      slippageBps: 0,
    });
    expect(q.venue).toBe('amm');
  });
});
