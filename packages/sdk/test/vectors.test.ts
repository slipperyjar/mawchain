/**
 * Shared vectors (02 §9): the TS math must match Go to the unit on every case, errors included.
 */
import { describe, expect, it } from 'vitest';
import { MathError } from '../src/errors.ts';
import { amm, curve } from '../src/math/index.ts';
import * as merkle from '../src/merkle.ts';
import { bridgeTA, denomFromTA, deriveTA, taFromDenom } from '../src/ta.ts';
import { vector } from './helpers.ts';

function expectMathError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(MathError);
    expect((e as MathError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}, got a result`);
}

describe('ta.json', () => {
  const cases = vector<Array<{ creator: string; saltHex: string; ta: string }>>('ta.json');
  it('has cases', () => expect(cases.length).toBeGreaterThan(0));
  it.each(cases)('deriveTA($creator, $saltHex)', ({ creator, saltHex, ta }) => {
    expect(deriveTA(creator, saltHex)).toBe(ta);
    expect(taFromDenom(denomFromTA(ta))).toBe(ta);
  });
});

interface SwapCase {
  name?: string;
  reserves: [string, string];
  feeBps: number;
  protocolShareBps?: number;
  amountIn?: string;
  amountOut?: string;
  protocolFee?: string;
  feeAmount?: string;
  error?: string;
}
interface AmmVectors {
  minimumLiquidity: string;
  exactIn: SwapCase[];
  exactOut: SwapCase[];
  multihop: Array<{
    name: string;
    side: 'exactIn' | 'exactOut';
    protocolShareBps: number;
    amountIn: string;
    amountOut: string;
    hops: SwapCase[];
  }>;
  liquidity: {
    initial: Array<{ a: string; b: string; shares?: string; error?: string }>;
    add: Array<{
      reserves: [string, string];
      totalShares: string;
      max: [string, string];
      shares?: string;
      amounts?: [string, string];
      error?: string;
    }>;
    remove: Array<{
      reserves: [string, string];
      totalShares: string;
      shares: string;
      amounts?: [string, string];
      error?: string;
    }>;
  };
}

describe('amm.json', () => {
  const v = vector<AmmVectors>('amm.json');

  it('minimum liquidity', () => expect(amm.MINIMUM_LIQUIDITY.toString()).toBe(v.minimumLiquidity));

  it.each(v.exactIn)('exactIn: $name', (c) => {
    const run = () =>
      amm.quoteExactIn(c.reserves[0], c.reserves[1], c.amountIn!, c.feeBps, c.protocolShareBps!);
    if (c.error) return expectMathError(run, c.error);
    expect(run()).toEqual({
      amountIn: c.amountIn,
      amountOut: c.amountOut,
      protocolFee: c.protocolFee,
      feeAmount: c.feeAmount,
    });
  });

  it.each(v.exactOut)('exactOut: $name', (c) => {
    const run = () =>
      amm.quoteExactOut(c.reserves[0], c.reserves[1], c.amountOut!, c.feeBps, c.protocolShareBps!);
    if (c.error) return expectMathError(run, c.error);
    expect(run()).toEqual({
      amountIn: c.amountIn,
      amountOut: c.amountOut,
      protocolFee: c.protocolFee,
      feeAmount: c.feeAmount,
    });
  });

  it.each(v.multihop)('multihop: $name', (c) => {
    const hops = c.hops.map((h) => ({
      reserveIn: h.reserves[0],
      reserveOut: h.reserves[1],
      feeBps: h.feeBps,
    }));
    const q =
      c.side === 'exactIn'
        ? amm.quoteRouteExactIn(hops, c.amountIn, c.protocolShareBps)
        : amm.quoteRouteExactOut(hops, c.amountOut, c.protocolShareBps);
    expect(q.amountIn).toBe(c.amountIn);
    expect(q.amountOut).toBe(c.amountOut);
    q.hops.forEach((h, i) => {
      const want = c.hops[i]!;
      expect(h).toEqual({
        amountIn: want.amountIn,
        amountOut: want.amountOut,
        protocolFee: want.protocolFee,
        feeAmount: want.feeAmount,
      });
    });
  });

  it.each(v.liquidity.initial)('initial liquidity $a × $b', (c) => {
    const run = () => amm.initialShares(c.a, c.b);
    if (c.error) return expectMathError(run, c.error);
    expect(run().shares).toBe(c.shares);
  });

  it.each(v.liquidity.add)('add liquidity %#', (c) => {
    const run = () =>
      amm.addLiquidityShares(c.reserves[0], c.reserves[1], c.totalShares, c.max[0], c.max[1]);
    if (c.error) return expectMathError(run, c.error);
    expect(run()).toEqual({ shares: c.shares, amount0: c.amounts![0], amount1: c.amounts![1] });
  });

  it.each(v.liquidity.remove)('remove liquidity %#', (c) => {
    const run = () => amm.removeLiquidity(c.reserves[0], c.reserves[1], c.totalShares, c.shares);
    if (c.error) return expectMathError(run, c.error);
    expect(run()).toEqual({ amount0: c.amounts![0], amount1: c.amounts![1] });
  });

  it('counts 94 cases like 02 §9 says', () => {
    const n =
      v.exactIn.length +
      v.exactOut.length +
      v.multihop.length +
      v.liquidity.initial.length +
      v.liquidity.add.length +
      v.liquidity.remove.length;
    expect(n).toBe(94);
  });
});

interface StateJson {
  vQuote: string;
  vToken: string;
  rQuote: string;
  rToken: string;
}
interface LaunchpadSeq {
  name: string;
  params: curve.CurveParams & {
    totalSupply: string;
    initialRealToken: string;
    graduationFee: string;
  };
  reservedToken: string;
  finalQuote: string;
  maxDevBuyToken: string;
  before: StateJson;
  steps: Array<{
    side: 'buy' | 'sell';
    amountIn: string;
    amountOut?: string;
    fee?: string;
    feeProtocol?: string;
    feeCreator?: string;
    curveQuote?: string;
    refund?: string;
    completes?: boolean;
    progressBps?: number;
    after?: StateJson;
    graduation?: curve.GraduationPreview;
    error?: string;
  }>;
}

describe('launchpad.json', () => {
  const seqs = vector<LaunchpadSeq[]>('launchpad.json');
  it('has 36 sequences', () => expect(seqs).toHaveLength(36));

  it.each(seqs)('$name', (seq) => {
    const p = seq.params;
    expect(curve.reservedToken(p)).toBe(seq.reservedToken);
    expect(curve.finalQuote(p)).toBe(seq.finalQuote);
    expect(curve.maxDevBuyTokens(p)).toBe(seq.maxDevBuyToken);

    let state: curve.CurveState = { ...seq.before, complete: false };
    for (const step of seq.steps) {
      const run = () =>
        step.side === 'buy'
          ? curve.quoteBuy(state, step.amountIn, p)
          : curve.quoteSell(state, step.amountIn, { ...p, initialRealToken: p.initialRealToken });
      if (step.error) {
        expectMathError(run, step.error);
        continue;
      }
      if (step.side === 'buy') {
        const q = curve.quoteBuy(state, step.amountIn, p);
        expect(q.tokensOut).toBe(step.amountOut);
        expect(q.quoteNet).toBe(step.curveQuote);
        expect(q.refund).toBe(step.refund);
        expect(q.fee).toEqual({
          total: step.fee,
          protocol: step.feeProtocol,
          creator: step.feeCreator,
        });
        expect(q.completes).toBe(step.completes ?? false);
        expect(q.state).toEqual(step.after);
        state = { ...q.state, complete: q.completes };
        if (step.graduation)
          expect(curve.graduationPreview(q.state.rQuote, p)).toEqual(step.graduation);
        else expect(q.completes).toBe(false);
      } else {
        const q = curve.quoteSell(state, step.amountIn, {
          ...p,
          initialRealToken: p.initialRealToken,
        });
        expect(q.quoteOut).toBe(step.amountOut);
        expect(q.quoteGross).toBe(step.curveQuote);
        expect(q.fee).toEqual({
          total: step.fee,
          protocol: step.feeProtocol,
          creator: step.feeCreator,
        });
        expect(q.state).toEqual(step.after);
        state = { ...q.state, complete: false };
      }
      expect(curve.progressBps(p.initialRealToken, state.rToken, state.complete)).toBe(
        step.progressBps,
      );
    }
  });
});

describe('merkle.json', () => {
  const trees =
    vector<Array<{ addresses: string[]; rootHex: string; proofs: Record<string, string[]> }>>(
      'merkle.json',
    );

  it.each(trees.map((t) => [t.addresses.length, t] as const))('tree of %i addresses', (_n, t) => {
    const tree = merkle.buildTree(t.addresses);
    expect(tree.rootHex).toBe(t.rootHex);
    for (const [addr, want] of Object.entries(t.proofs)) {
      expect(merkle.proofHex(tree, addr)).toEqual(want);
      expect(merkle.verify(t.rootHex, addr, want)).toBe(true);
    }
  });

  it('rejects foreign addresses and tampered proofs', () => {
    const t = trees[1]!;
    const tree = merkle.buildTree(t.addresses);
    const [addr, path] = Object.entries(t.proofs)[0]!;
    expect(merkle.proof(tree, 'maw1notinthelist')).toBeNull();
    expect(merkle.verify(t.rootHex, 'maw1notinthelist', path)).toBe(false);
    const bad = [...path];
    bad[0] = bad[0]!.replace(/^./, (c) => (c === '0' ? '1' : '0'));
    expect(merkle.verify(t.rootHex, addr, bad)).toBe(false);
  });
});

describe('bridge.json', () => {
  const v = vector<{ assets: Array<{ originChain: string; originAddress: string; ta: string }> }>(
    'bridge.json',
  );
  it('derives every wrapped token like x/bridge', () => {
    expect(v.assets.length).toBeGreaterThanOrEqual(4);
    for (const a of v.assets) expect(bridgeTA(a.originChain, a.originAddress)).toBe(a.ta);
  });
});
