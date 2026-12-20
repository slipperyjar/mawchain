import { describe, expect, it } from 'vitest';
import { links } from '@degen/sdk/links';
import { impliedSupply, makersSplit, volumeSplit } from '../src/lib/metrics';
import { canEditProfile, checkLinks, displayLinks, MAX_PROFILE_LINKS } from '../src/lib/profile';
import { moversOf } from '../src/lib/movers';
import { normalizeWatchlist, mergeWatchlists } from '../src/lib/watchlist';
import { mergeLive, tradeTone, withFresh, type MergeCache } from '../src/data/live';
import { boostAmount } from '../src/components/token/BoostDialog';
import { bannerFileError } from '../src/components/token/ProfileEditor';
import { minQuoteOf } from '../src/components/token/tabs';
import { buyHref, isTimeframe } from '../src/pages/TokenPage';
import { CREATOR, OTHER, stats, taOf, token } from './fixtures';

describe('token metrics', () => {
  it('splits volume into buy and sell without float, never below zero', () => {
    const s = stats({
      volumeQuote: { m5: '0.25', h1: '0.45', h6: '3.5', h24: '3.5' },
      volumeBuyQuote: { m5: '0', h1: '0.2', h6: '3.25', h24: '9' },
    });
    expect(volumeSplit(s, 'h1')).toEqual({ buy: '0.2', sell: '0.25' });
    expect(volumeSplit(s, 'h24')).toEqual({ buy: '3.5', sell: '0' });
    expect(volumeSplit(stats(), 'h1')).toBeNull();
  });

  it('splits makers when the indexer sends buyers and sellers', () => {
    const W = { m5: 1, h1: 2, h6: 3, h24: 4 };
    expect(makersSplit(stats({ buyers: W, sellers: W }), 'h6')).toEqual({ buy: 3, sell: 3 });
    expect(makersSplit(stats(), 'h6')).toBeNull();
  });

  it('derives the mcap supply from mcap ÷ price, else total supply', () => {
    expect(impliedSupply(token(1, {}, { priceQuote: '0.0125', mcapQuote: '12500' }))).toBe(
      '1000000',
    );
    expect(
      impliedSupply(token(1, { totalSupply: '5000000' }, { priceQuote: '0', mcapQuote: '0' })),
    ).toBe('5');
  });

  it('keeps only the right sign for gainers and losers', () => {
    const up = token(1, {}, { change: { m5: '1', h1: '5', h6: '0', h24: '0' } });
    const down = token(2, {}, { change: { m5: '1', h1: '-5', h6: '0', h24: '0' } });
    const flat = token(3);
    expect(moversOf([up, down, flat], 'h1', 'gainers')).toEqual([up]);
    expect(moversOf([up, down, flat], 'h1', 'losers')).toEqual([down]);
  });
});

describe('token profile rules', () => {
  it('lets only the creator or a non-empty metadata admin edit', () => {
    expect(canEditProfile(CREATOR, CREATOR, null)).toBe(true);
    expect(canEditProfile(OTHER, CREATOR, OTHER)).toBe(true);
    expect(canEditProfile(OTHER, CREATOR, null)).toBe(false);
    expect(canEditProfile(null, CREATOR, null)).toBe(false);
    expect(canEditProfile('', '', '')).toBe(false);
  });

  it('validates links: https only, labels cleaned, blank rows dropped, at most 6', () => {
    const r = checkLinks([
      { label: ' Site​ ', url: 'https://mud.example/' },
      { label: '', url: '' },
      { label: 'Bad', url: 'javascript:alert(1)' },
      { label: '', url: 'https://docs.mud.example/a' },
      { label: 'Plain', url: 'http://mud.example' },
    ]);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([
      null,
      null,
      'Use a full https:// link',
      null,
      'Use a full https:// link',
    ]);
    expect(r.links).toEqual([
      { label: 'Site', url: 'https://mud.example/' },
      { label: 'docs.mud.example', url: 'https://docs.mud.example/a' },
    ]);
    const many = Array.from({ length: 8 }, (_, i) => ({
      label: `L${i}`,
      url: `https://a.example/${i}`,
    }));
    const r2 = checkLinks(many);
    expect(r2.ok).toBe(false);
    expect(r2.links).toHaveLength(MAX_PROFILE_LINKS);
    expect(r2.errors.filter(Boolean)).toHaveLength(2);
  });

  it('renders only safe links from a stored profile', () => {
    const shown = displayLinks({
      ta: taOf(1),
      banner: null,
      updatedAt: 1,
      boostScore: 0,
      links: [
        { label: 'ok', url: 'https://ok.example' },
        { label: 'bad', url: 'javascript:alert(1)' },
        { label: '‮gnp.exe', url: 'https://x.example' },
      ],
    });
    expect(shown.map((l) => l.label)).toEqual(['ok', 'gnp.exe']);
  });

  it('checks banner type and size before upload', () => {
    expect(bannerFileError({ type: 'image/png', size: 1024 })).toBeNull();
    expect(bannerFileError({ type: 'image/svg+xml', size: 10 })).toMatch(/PNG/);
    expect(bannerFileError({ type: 'image/png', size: 3 * 1024 * 1024 })).toMatch(/2 MB/);
    expect(bannerFileError({ type: 'image/gif', size: 3 * 1024 * 1024 })).toBeNull();
  });
});

describe('token page actions', () => {
  it('Buy goes to Pump on the curve, Swap with a pool, nowhere without one', () => {
    const ta = taOf(1);
    expect(buyHref({ ta, status: 'curve' })).toBe(links().pump.token(ta));
    expect(buyHref({ ta, status: 'graduated' })).toBe(links().swap.home({ out: `t/${ta}` }));
    expect(buyHref({ ta, status: 'none' })).toBeNull();
    expect(isTimeframe('15m')).toBe(true);
    expect(isTimeframe('2m')).toBe(false);
  });

  it('boost amount: whole base units, positive, within balance', () => {
    expect(boostAmount('100', '200000000')).toEqual({ amount: '100000000', error: null });
    expect(boostAmount('0', null).error).toMatch(/above zero/);
    expect(boostAmount('300', '200000000').error).toMatch(/Not enough/);
    expect(boostAmount('', null)).toEqual({ amount: null, error: null });
    expect(boostAmount('0.0000001', null).error).toMatch(/above zero/);
  });

  it('min trade amount in DEGEN becomes base units', () => {
    expect(minQuoteOf('1.5')).toBe('1500000');
    expect(minQuoteOf('')).toBeUndefined();
    expect(minQuoteOf('0')).toBeUndefined();
  });
});

describe('watchlist and live rows', () => {
  it('normalizes and merges watchlists (server order first, no junk)', () => {
    const a = taOf(1);
    const b = taOf(2);
    expect(normalizeWatchlist([a, a, 'junk', b])).toEqual([a, b]);
    expect(mergeWatchlists([b], [a, b])).toEqual([b, a]);
  });

  it('picks the flash tone from new trades and keeps the newer stats', () => {
    const prev = stats({
      txns: {
        m5: { buys: 1, sells: 0 },
        h1: { buys: 1, sells: 0 },
        h6: { buys: 1, sells: 0 },
        h24: { buys: 1, sells: 0 },
      },
    });
    const more = stats({
      txns: {
        m5: { buys: 1, sells: 2 },
        h1: { buys: 1, sells: 2 },
        h6: { buys: 1, sells: 2 },
        h24: { buys: 1, sells: 2 },
      },
      updatedAt: 2_000,
    });
    expect(tradeTone(prev, more)).toBe('down');
    expect(tradeTone(prev, prev)).toBeNull();
    expect(tradeTone(null, more)).toBeNull();
    const row = token(1);
    const merged = mergeLive([row], new Map([[row.ta as string, more]]));
    expect(merged[0]?.stats.updatedAt).toBe(2_000);
    expect(withFresh([token(2), row], [row]).map((t) => t.symbol)).toEqual(['TKN2', 'TKN1']);
  });

  it('keeps unchanged merged rows as the same object across live flushes', () => {
    const a = token(1);
    const b = token(2);
    const cache: MergeCache = new Map();
    const sa = stats({ updatedAt: 2_000 });
    const sb = stats({ updatedAt: 2_000 });
    const first = mergeLive(
      [a, b],
      new Map([
        [a.ta as string, sa],
        [b.ta as string, sb],
      ]),
      cache,
    );
    const sb2 = stats({ updatedAt: 3_000 });
    const second = mergeLive(
      [a, b],
      new Map([
        [a.ta as string, sa],
        [b.ta as string, sb2],
      ]),
      cache,
    );
    expect(second[0]).toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
    expect(second[1]?.stats.updatedAt).toBe(3_000);
    // a token that left the list is dropped from the cache
    mergeLive([b], new Map([[b.ta as string, sb2]]), cache);
    expect([...cache.keys()]).toEqual([b.ta]);
  });
});
