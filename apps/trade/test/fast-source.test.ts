import { describe, expect, it, vi } from 'vitest';
import { denomFromTA, Router, type RouterParams } from '@degen/sdk';
import { curve as curveMath } from '@degen/sdk/math';
import { FastRouterSource, PARAMS_TTL_MS, SNAPSHOT_TTL_MS } from '../src/trade/fast-source';
import { curveState, stats, TA } from './fixtures';

const PARAMS: RouterParams = {
  curve: curveMath.DEFAULT_CURVE_PARAMS,
  protocolShareBps: 7000,
  maxHops: 3,
};
const INITIAL = curveMath.newCurveState(PARAMS.curve);

/** Chain REST double: counts calls so a test can assert "no network". */
function fakeClient(over: { complete?: boolean } = {}) {
  const calls = { curve: 0, pools: 0, params: 0 };
  const client = {
    calls,
    routerParams: vi.fn(async () => {
      calls.params++;
      return PARAMS;
    }),
    getCurve: vi.fn(async (ta: string) => {
      calls.curve++;
      return {
        curve: {
          ta,
          ...INITIAL,
          initialRealToken: String(PARAMS.curve.initialRealToken),
          complete: over.complete ?? false,
        },
      } as never;
    }),
    getPoolsByDenom: vi.fn(async (denom: string) => {
      calls.pools++;
      return [
        {
          id: '7',
          denom0: denom < 'udegen' ? denom : 'udegen',
          denom1: denom < 'udegen' ? 'udegen' : denom,
          reserve0: '1000000000000',
          reserve1: '1000000000000',
          feeBps: 30,
        },
      ] as never;
    }),
    getPool: vi.fn(),
  };
  return client;
}

/** Stats of the curve after `boughtTokens` left it (v_token and r_token move together). */
function liveStats(boughtTokens: bigint, quoteIn: bigint) {
  return stats({
    curve: curveState({
      vQuote: String(BigInt(INITIAL.vQuote) + quoteIn),
      vToken: String(BigInt(INITIAL.vToken) - boughtTokens),
      rQuote: String(quoteIn),
      rToken: String(BigInt(INITIAL.rToken) - boughtTokens),
    }),
  });
}

describe('FastRouterSource', () => {
  it('derives initial_real_token from live reserves once params are known', async () => {
    const client = fakeClient();
    const src = new FastRouterSource(client);
    await src.getParams();
    src.ingestStats(TA, liveStats(5_000_000_000n, 1_000_000n));
    expect(src.isWarm(TA)).toBe(true);
    const c = await src.getCurve(TA);
    expect(c?.initialRealToken).toBe(String(PARAMS.curve.initialRealToken));
    expect(client.calls.curve).toBe(0);
  });

  it('quotes a live token without any network call', async () => {
    const client = fakeClient();
    const src = new FastRouterSource(client);
    await src.warm(TA); // params + one exact curve read
    src.ingestStats(TA, liveStats(5_000_000_000n, 1_000_000n));
    const before = { ...client.calls };
    const release = src.holdToken(TA);
    const router = new Router(src);
    const q = await router.quote({
      denomIn: 'udegen',
      denomOut: denomFromTA(TA),
      amount: 10_000_000n,
      side: 'exactIn',
      slippageBps: 1000,
    });
    expect(q.venue).toBe('curve');
    expect(BigInt(q.expectedOut)).toBeGreaterThan(0n);
    expect(client.calls).toEqual(before);
    release();
  });

  it('warms once: concurrent and repeated calls share the reads', async () => {
    const client = fakeClient();
    const src = new FastRouterSource(client);
    await Promise.all([src.warm(TA), src.warm(TA), src.warm(TA)]);
    await src.warm(TA);
    expect(client.calls).toEqual({ curve: 1, pools: 0, params: 1 });
  });

  it('re-reads a stale snapshot unless its channel is live', async () => {
    let now = 0;
    const client = fakeClient();
    const src = new FastRouterSource(client, { now: () => now });
    await src.warm(TA);
    now = SNAPSHOT_TTL_MS + 1;
    expect(src.isWarm(TA)).toBe(false);
    const release = src.holdToken(TA);
    expect(src.isWarm(TA)).toBe(true);
    release();
    await src.getCurve(TA);
    expect(client.calls.curve).toBe(2);
  });

  it('re-reads a live curve once after our own fill, then trusts it again', async () => {
    const client = fakeClient();
    const src = new FastRouterSource(client);
    await src.warm(TA);
    const release = src.holdToken(TA);
    expect(src.isWarm(TA)).toBe(true);
    // our buy landed: the live feed has not shown it yet
    src.markBehind(TA);
    expect(src.isWarm(TA)).toBe(false);
    await src.getCurve(TA);
    expect(client.calls.curve).toBe(2);
    expect(src.isWarm(TA)).toBe(true);
    await src.getCurve(TA);
    expect(client.calls.curve).toBe(2);
    release();
  });

  it('re-reads the pools, not the final curve, of a graduated token after our fill', async () => {
    const client = fakeClient({ complete: true });
    const src = new FastRouterSource(client);
    await src.warm(TA);
    const release = src.holdPool(7);
    expect(src.isWarm(TA)).toBe(true);
    src.markBehind(TA);
    expect(src.isWarm(TA)).toBe(false);
    await src.warm(TA);
    expect(client.calls).toEqual({ curve: 1, pools: 2, params: 1 });
    expect(src.isWarm(TA)).toBe(true);
    release();
  });

  it('serves cached params and refreshes them in the background', async () => {
    let now = 0;
    const client = fakeClient();
    const src = new FastRouterSource(client, { now: () => now });
    await src.getParams();
    now = PARAMS_TTL_MS + 1;
    const p = await src.getParams();
    expect(p).toBe(PARAMS);
    await Promise.resolve();
    expect(client.calls.params).toBe(2);
  });

  it('lists the pools of a graduated token and routes through them', async () => {
    const client = fakeClient({ complete: true });
    const src = new FastRouterSource(client);
    await src.warm(TA);
    expect(src.venueOf(TA)).toBe('amm');
    expect(src.isWarm(TA)).toBe(true);
    const router = new Router(src);
    const q = await router.quote({
      denomIn: denomFromTA(TA),
      denomOut: 'udegen',
      amount: 1_000_000n,
      side: 'exactIn',
      slippageBps: 300,
    });
    expect(q.venue).toBe('amm');
    expect(client.calls.pools).toBe(1);
  });
});
