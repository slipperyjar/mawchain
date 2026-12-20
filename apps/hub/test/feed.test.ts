import { describe, expect, it } from 'vitest';
import {
  FEED_MAX,
  LARGE_TRADE_UDEGEN,
  fromMint,
  fromToken,
  fromTrade,
  isLargeTrade,
  mergeFeed,
  type FeedItem,
} from '../src/data/feed.ts';
import { mint, token, trade } from './fixtures.ts';

const item = (id: string, ts: number): FeedItem => ({
  id,
  kind: 'launch',
  ts,
  subject: id,
  seed: id,
  image: null,
  amount: null,
  side: null,
  actor: null,
  actorName: null,
  href: '#',
});

describe('feed items', () => {
  it('launches link to the coin page and credit the creator', () => {
    const it = fromToken(token(1, 10), 'launch');
    expect(it).toMatchObject({
      id: 'launch:maw1ta0001',
      kind: 'launch',
      ts: 10,
      actor: 'maw1creator',
    });
    expect(it.href).toContain('maw1ta0001');
  });

  it('graduations use the graduation time and link to the pool when there is one', () => {
    const t = token(2, 10);
    t.stats.curve = { graduatedAt: 99 } as never;
    t.stats.topPoolId = 7;
    const it = fromToken(t, 'graduation');
    expect(it.ts).toBe(99);
    expect(it.actor).toBeNull();
    expect(it.href).toMatch(/7/);
  });

  it('trades carry side, amount and trader; mints carry price and minter', () => {
    expect(fromTrade(trade('1:0:0', 5, '42'), '$X', null)).toMatchObject({
      kind: 'trade',
      side: 'buy',
      amount: '42',
      actor: 'maw1trader',
    });
    expect(fromMint(mint('m1', 6), { name: 'Drop', image: null })).toMatchObject({
      kind: 'mint',
      amount: '5000000',
      actor: 'maw1minter',
      subject: 'Drop',
    });
  });

  it('large trade threshold compares BigInt base units', () => {
    expect(isLargeTrade(trade('a', 1, (LARGE_TRADE_UDEGEN - 1n).toString()))).toBe(false);
    expect(isLargeTrade(trade('b', 1, LARGE_TRADE_UDEGEN.toString()))).toBe(true);
    expect(isLargeTrade(trade('c', 1, '1e30'))).toBe(false);
  });
});

describe('mergeFeed', () => {
  it('de-duplicates by id, keeps newest first and caps the list', () => {
    const prev = [item('a', 3), item('b', 2)];
    const merged = mergeFeed(prev, [item('b', 5), item('c', 1)]);
    expect(merged.map((i) => `${i.id}@${i.ts}`)).toEqual(['b@5', 'a@3', 'c@1']);
    const many = Array.from({ length: FEED_MAX + 10 }, (_, i) => item(`x${i}`, i));
    expect(mergeFeed([], many)).toHaveLength(FEED_MAX);
    expect(mergeFeed([], many)[0]!.ts).toBe(FEED_MAX + 9);
  });

  it('returns the same array when nothing arrives (no re-render)', () => {
    const prev = [item('a', 1)];
    expect(mergeFeed(prev, [])).toBe(prev);
  });
});
