/**
 * Pump quotes = chain results to the unit: every step of packages/config/vectors/launchpad.json
 * (generated from x/launchpad) goes through the panel's quote path, plus the pre-sign re-check,
 * the dev buy preview and its cap.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MathError, math, minWithSlippage, type CurveParams } from '@degen/sdk';
import { describe, expect, it } from 'vitest';
import {
  graduationTarget,
  liveCurveOf,
  maxDevBuyQuote,
  previewDevBuy,
  quoteCurveTrade,
  recheckOnChain,
  type LiveCurve,
} from '../src/lib/curve';

interface State {
  vQuote: string;
  vToken: string;
  rQuote: string;
  rToken: string;
}
interface Step {
  side: 'buy' | 'sell';
  amountIn: string;
  amountOut?: string;
  fee?: string;
  refund?: string;
  completes?: boolean;
  progressBps: number;
  after?: State;
  error?: string;
}
type VectorParams = {
  [K in keyof Omit<CurveParams, 'maxDevBuyBps'>]: CurveParams[K] extends number ? number : string;
};
interface Vector {
  name: string;
  params: VectorParams;
  before: State;
  steps: Step[];
}

const vectors = JSON.parse(
  readFileSync(resolve(process.cwd(), '../../packages/config/vectors/launchpad.json'), 'utf8'),
) as Vector[];

const PARAMS = { ...vectors[0]!.params, maxDevBuyBps: 1000 } satisfies CurveParams;

describe('quoteCurveTrade matches the chain vectors', () => {
  it.each(vectors.map((v) => [v.name, v] as const))('%s', (_name, v) => {
    let curve: LiveCurve = {
      ...v.before,
      complete: false,
      initialRealToken: v.params.initialRealToken,
    };
    for (const step of v.steps) {
      if (step.error) {
        try {
          quoteCurveTrade(curve, step.side, step.amountIn, v.params, 0);
          expect.unreachable(`expected ${step.error}`);
        } catch (e) {
          expect(e).toBeInstanceOf(MathError);
          expect((e as MathError).code).toBe(step.error);
        }
        continue;
      }
      const q = quoteCurveTrade(curve, step.side, step.amountIn, v.params, 0);
      expect(q.expectedOut).toBe(step.amountOut);
      expect(q.fees).toBe(step.fee);
      expect(q.venue).toBe('curve');
      expect(q.completes).toBe(step.completes === true);
      expect(q.after).toEqual(step.after);
      expect(q.progressAfterBps).toBe(step.progressBps);
      if (step.side === 'buy') expect(q.refund).toBe(step.refund ?? '0');
      curve = { ...curve, ...q.after, complete: q.completes };
    }
  });
});

describe('slippage and the pre-sign re-check', () => {
  const fresh: LiveCurve = liveCurveOf(
    {
      ...math.curve.newCurveState(PARAMS),
      progressBps: 0,
      complete: false,
      graduatedPoolId: null,
      graduatedAt: null,
      creatorFeesAccrued: '0',
    },
    PARAMS.initialRealToken,
  );

  it('minOut is the expected output minus slippage, rounded down', () => {
    const q = quoteCurveTrade(fresh, 'buy', '50000000', PARAMS, 200);
    expect(q.minOut).toBe(minWithSlippage(q.expectedOut, 200));
    expect(BigInt(q.minOut)).toBeLessThan(BigInt(q.expectedOut));
  });

  it('passes on an unchanged curve', () => {
    const q = quoteCurveTrade(fresh, 'buy', '50000000', PARAMS, 100);
    const r = recheckOnChain(fresh, 'buy', '50000000', q.minOut, PARAMS);
    expect(r.ok).toBe(true);
  });

  it('refuses when someone bought in between and the output fell under minOut', () => {
    const q = quoteCurveTrade(fresh, 'buy', '50000000', PARAMS, 50);
    const front = quoteCurveTrade(fresh, 'buy', '2000000000', PARAMS, 0);
    const moved: LiveCurve = { ...fresh, ...front.after };
    const r = recheckOnChain(moved, 'buy', '50000000', q.minOut, PARAMS);
    expect(r).toMatchObject({ ok: false, reason: 'slippage' });
  });

  it('refuses a curve that completed (graduated) before signing', () => {
    const r = recheckOnChain({ ...fresh, complete: true }, 'buy', '50000000', '0', PARAMS);
    expect(r).toEqual({ ok: false, reason: 'complete' });
  });
});

describe('dev buy (first buy at creation)', () => {
  it('previews tokens from the initial state', () => {
    const p = previewDevBuy('100000000', PARAMS);
    const q = math.curve.quoteBuy(math.curve.newCurveState(PARAMS), '100000000', PARAMS);
    expect(p).toMatchObject({ tokensOut: q.tokensOut, fee: q.fee.total, tooLarge: false });
    expect(previewDevBuy('0', PARAMS)).toBeNull();
  });

  it('the cap: maxDevBuyQuote is the largest amount within max_dev_buy_bps', () => {
    const cap = BigInt(math.curve.maxDevBuyTokens(PARAMS));
    expect(cap).toBe(79_310_000_000_000n);
    const max = maxDevBuyQuote(PARAMS);
    const atMax = previewDevBuy(max, PARAMS);
    expect(atMax?.tooLarge).toBe(false);
    expect(BigInt(atMax?.tokensOut ?? '0')).toBeLessThanOrEqual(cap);
    const over = previewDevBuy((BigInt(max) + 1n).toString(), PARAMS);
    expect(over?.tooLarge).toBe(true);
  });

  it('graduation target is the curve final quote (~8500 DEGEN with defaults)', () => {
    expect(graduationTarget(PARAMS)).toBe('8500535906');
  });
});
