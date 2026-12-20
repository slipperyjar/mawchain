import { describe, expect, it, vi } from 'vitest';
import {
  DAY_MS,
  MAX_PAGES,
  countNewTokens,
  countNftSales,
  sumPoolVolume,
} from '../src/data/stats.ts';
import { collection, pool, token } from './fixtures.ts';

const NOW = 1_800_000_000_000;

describe('countNewTokens', () => {
  it('counts until the first token older than 24 h', async () => {
    const tokens = vi.fn(async (_q: { sort: string; status: string; limit: number }) => ({
      items: [
        token(1, NOW - 1000),
        token(2, NOW - DAY_MS + 1),
        token(3, NOW - DAY_MS - 1),
        token(4, NOW - 5),
      ],
      next: 'c2',
    }));
    await expect(countNewTokens({ tokens } as never, NOW)).resolves.toEqual({
      value: 2,
      capped: false,
    });
    expect(tokens).toHaveBeenCalledTimes(1);
    expect(tokens.mock.calls[0]![0]).toMatchObject({ sort: 'new', status: 'all', limit: 200 });
  });

  it('follows cursors and reports a capped count past the page budget', async () => {
    const tokens = vi.fn(async (q: { cursor?: string }) => ({
      items: [token(Number(q.cursor ?? 0), NOW - 10)],
      next: String(Number(q.cursor ?? 0) + 1),
    }));
    await expect(countNewTokens({ tokens } as never, NOW)).resolves.toEqual({
      value: MAX_PAGES,
      capped: true,
    });
    expect(tokens.mock.calls.map((c) => c[0].cursor)).toEqual([undefined, '1', '2', '3', '4']);
  });
});

describe('sumPoolVolume', () => {
  it('sums decimal volumes exactly (no float) and stops at the first idle pool', async () => {
    const pools = vi.fn(async () => ({
      items: [
        pool(1, '0.1'),
        pool(2, '0.2'),
        pool(3, '1234567890.000000000000000001'),
        pool(4, '0'),
        pool(5, '9'),
      ],
      next: 'more',
    }));
    const r = await sumPoolVolume({ pools } as never);
    expect(r).toEqual({ value: '1234567890.300000000000000001', capped: false });
    expect(pools).toHaveBeenCalledTimes(1);
  });
});

describe('countNftSales', () => {
  it('adds sales24h across collections sorted by volume', async () => {
    const nftCollections = vi.fn(async (q: { cursor?: string }) =>
      q.cursor
        ? { items: [collection('b', 1, '5'), collection('c', 0, '0')], next: null }
        : { items: [collection('a', 3, '100')], next: 'p2' },
    );
    await expect(countNftSales({ nftCollections } as never)).resolves.toEqual({
      value: 4,
      capped: false,
    });
  });
});
