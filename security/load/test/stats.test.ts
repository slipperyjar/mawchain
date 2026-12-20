import { describe, expect, it } from 'vitest';
import { Counter, due, nth, parseMix, percentile, pickWeighted, summarize } from '../src/stats.ts';

describe('load statistics', () => {
  it('nearest-rank percentiles', () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 95)).toBe(95);
    expect(percentile(v, 100)).toBe(100);
    expect(percentile([7], 99)).toBe(7);
    expect(percentile([], 50)).toBeNull();
    expect(() => percentile(v, 101)).toThrow();
  });

  it('summaries do not depend on input order', () => {
    expect(summarize([5, 1, 3])).toEqual(summarize([3, 5, 1]));
    expect(summarize([])).toEqual({ n: 0, min: null, p50: null, p95: null, p99: null, max: null });
  });

  it('weighted picks follow the table', () => {
    const w = { buy: 40, sell: 20, swap: 25, send: 15 } as const;
    expect(pickWeighted(w, 0)).toBe('buy');
    expect(pickWeighted(w, 0.399)).toBe('buy');
    expect(pickWeighted(w, 0.4)).toBe('sell');
    expect(pickWeighted(w, 0.85)).toBe('send');
    expect(pickWeighted(w, 0.999999)).toBe('send');
  });

  it('parses a mix and refuses unknown or negative entries', () => {
    expect(parseMix('buy:40,sell:20', ['buy', 'sell', 'swap'] as const)).toEqual({
      buy: 40,
      sell: 20,
      swap: 0,
    });
    expect(() => parseMix('mint:1', ['buy'] as const)).toThrow(/bad mix entry/);
    expect(() => parseMix('buy:-1', ['buy'] as const)).toThrow(/bad weight/);
  });

  it('paces a constant rate', () => {
    expect(due(200, 1000, 0)).toBe(200);
    expect(due(200, 1000, 150)).toBe(50);
    expect(due(200, 1000, 250)).toBe(0);
    expect(due(3, 500, 0)).toBe(1);
  });

  it('counts', () => {
    const c = new Counter();
    c.add('a');
    c.add('b', 3);
    expect(c.total()).toBe(4);
    expect(c.toJSON()).toEqual({ b: 3, a: 1 });
  });

  it('nth throws instead of returning undefined', () => {
    expect(nth(['a', 'b'], 1)).toBe('b');
    expect(() => nth(['a'], 1)).toThrow(RangeError);
    expect(() => nth([], 0)).toThrow(RangeError);
  });

  it('summarizes millions of samples without overflowing the stack', () => {
    const v = Array.from({ length: 2_000_000 }, (_, i) => (i * 7919) % 1000);
    const s = summarize(v);
    expect(s).toEqual({ n: 2_000_000, min: 0, p50: 499, p95: 949, p99: 989, max: 999 });
  });
});
