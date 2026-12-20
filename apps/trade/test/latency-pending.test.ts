import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Address, TokenAddress } from '@degen/types';
import { LatencyLog, span, stats } from '../src/trade/latency';
import { CONFIRM_GRACE_MS, PendingTrades, type PendingTrade } from '../src/trade/pending';

describe('latency log', () => {
  it('computes percentiles', () => {
    expect(stats([])).toEqual({ n: 0, p50: null, p95: null, last: null });
    const s = stats([30, 10, 20, 40, 100]);
    expect(s).toEqual({ n: 5, p50: 30, p95: 100, last: 100 });
  });

  it('records the first mark of each stage and summarizes the successful samples', () => {
    let t = 0;
    const log = new LatencyLog(() => t);
    const seen: number[] = [];
    log.subscribe(() => seen.push(log.getVersion()));
    log.start({ id: 'a', ta: 'x', side: 'buy', wallet: 'w', venue: 'curve', warm: true, t0: 0 });
    t = 40;
    log.mark('a', 'sent', { height: 10 });
    t = 60;
    log.mark('a', 'sent', { height: 11 }); // a retried broadcast keeps the first time
    t = 1_100;
    log.mark('a', 'included', { height: 11 });
    t = 1_050; // the indexer's trade arrived before the inclusion watcher: clamps to 0
    log.mark('a', 'ui');
    log.start({ id: 'b', ta: 'x', side: 'sell', wallet: 'w', venue: 'amm', warm: false, t0: 0 });
    t = 500;
    log.mark('b', 'sent');
    log.fail('b');

    const a = log.list()[0];
    expect(a && span(a, 't0', 'sent')).toBe(40);
    expect(a?.sentHeight).toBe(10);
    const sum = log.summary();
    expect(sum.clickToSent.n).toBe(1);
    expect(sum.clickToSent.p50).toBe(40);
    expect(sum.sentToIncluded.p50).toBe(1_060);
    expect(sum.blocksToInclusion.p50).toBe(1);
    expect(sum.includedToUi.p50).toBe(0);
    expect(sum.warmShare).toBe(1);
    expect(seen.length).toBeGreaterThan(5);
  });

  it('keeps the last 50 samples', () => {
    const log = new LatencyLog(() => 0);
    for (let i = 0; i < 60; i++)
      log.start({
        id: String(i),
        ta: 'x',
        side: 'buy',
        wallet: 'w',
        venue: null,
        warm: false,
        t0: 0,
      });
    expect(log.list()).toHaveLength(50);
    expect(log.list()[0]?.id).toBe('10');
  });
});

describe('pending trades', () => {
  afterEach(() => vi.useRealTimers());

  const W = 'maw1wallet' as Address;
  const TA = 'maw1token' as TokenAddress;
  const make = (p: PendingTrades, over: Partial<PendingTrade> = {}): PendingTrade => ({
    id: p.nextId(),
    side: 'buy',
    tokenAmount: '100',
    quoteAmount: '10',
    wallet: W,
    ta: TA,
    venue: 'curve',
    txHash: null,
    status: 'signing',
    ts: 0,
    sampleId: 's',
    ...over,
  });

  it('confirms by tx hash in any case', () => {
    const p = new PendingTrades();
    const a = make(p);
    const b = make(p, { wallet: 'maw1other' as Address });
    p.add(a);
    p.add(b);
    p.update(a.id, { txHash: 'abcdef', status: 'sent' });
    expect(p.of(W, TA)).toHaveLength(1);
    expect(p.confirm('ABCDEF').map((t) => t.id)).toEqual([a.id]);
    expect(p.getAll().map((t) => t.id)).toEqual([b.id]);
    expect(p.confirm('ABCDEF')).toEqual([]);
    p.dispose();
  });

  it('drops an included trade the indexer never reports', () => {
    vi.useFakeTimers();
    const p = new PendingTrades();
    const a = make(p);
    p.add(a);
    p.update(a.id, { txHash: 'AA', status: 'included' });
    vi.advanceTimersByTime(CONFIRM_GRACE_MS - 1);
    expect(p.getAll()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(p.getAll()).toHaveLength(0);
    p.dispose();
  });

  it('notifies subscribers on every change', () => {
    const p = new PendingTrades();
    const cb = vi.fn();
    const off = p.subscribe(cb);
    const a = make(p);
    p.add(a);
    p.update(a.id, { status: 'sent' });
    p.update('missing', { status: 'sent' });
    p.remove(a.id);
    off();
    p.add(make(p));
    expect(cb).toHaveBeenCalledTimes(3);
    p.dispose();
  });
});
