/**
 * Pure helpers of the board, live stats, image crop, lookalike check, thread, share link,
 * errors and router search params.
 */
import { ApiError, MathError, ValidationError, WalletError, links } from '@degen/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickKing, visibleOnBoard } from '../src/hooks/useBoard';
import { buildThread, replyParent } from '../src/hooks/useComments';
import { shouldIntercept } from '../src/hooks/useLinkInterceptor';
import {
  ACCEPTED_TYPES,
  MAX_GIF_BYTES,
  MAX_UPLOAD_BYTES,
  checkImageFile,
  clampOffset,
  cropRect,
  maxOffset,
} from '../src/lib/crop';
import { errorLine, humanizeError } from '../src/lib/errors';
import { Batcher, LiveStatsStore, tradeSide } from '../src/lib/live';
import { findLookalike, skeleton } from '../src/lib/lookalike';
import { X_INTENT_URL, shareOnXUrl } from '../src/lib/share';
import { parseBoardSearch, parseTokenSearch } from '../src/router';
import { columnsFor } from '../src/pages/BoardPage';
import { DEFAULT_FILTERS, type BoardFilters } from '../src/state/settings';
import { holderShares } from '../src/components/token/Thread';
import { CREATOR, TA, comment, curveState, stats, token, withTxns } from './fixtures';

describe('tradeSide', () => {
  const base = withTxns(stats(), 4, 2, 1);
  it('is null without a previous snapshot or without new trades', () => {
    expect(tradeSide(undefined, base)).toBeNull();
    expect(tradeSide(base, withTxns(base, 4, 2, 2))).toBeNull();
  });
  it('picks the side whose counter grew more (ties go to buy)', () => {
    expect(tradeSide(base, withTxns(base, 5, 2, 2))).toBe('buy');
    expect(tradeSide(base, withTxns(base, 4, 3, 2))).toBe('sell');
    expect(tradeSide(base, withTxns(base, 5, 3, 2))).toBe('buy');
    expect(tradeSide(base, withTxns(base, 5, 5, 2))).toBe('sell');
  });
  it('ignores counters that fell (24 h window rolled)', () => {
    expect(tradeSide(base, withTxns(base, 3, 1, 2))).toBeNull();
  });
});

describe('LiveStatsStore', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('applies a burst of updates once per batch and flashes the trade side', () => {
    const store = new LiveStatsStore(250, 600);
    const s0 = withTxns(stats(), 0, 0, 1);
    store.seed(TA, s0);
    const cb = vi.fn();
    store.subscribe(TA, cb);

    store.push(TA, withTxns(s0, 1, 0, 2));
    store.push(TA, withTxns(s0, 2, 0, 3));
    store.push(TA, withTxns(s0, 3, 0, 4));
    expect(cb).not.toHaveBeenCalled();
    expect(store.get(TA)?.stats.updatedAt).toBe(1);

    vi.advanceTimersByTime(250);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(store.get(TA)).toMatchObject({ flash: 'buy', flashSeq: 1 });
    expect(store.get(TA)?.stats.updatedAt).toBe(4);

    vi.advanceTimersByTime(599);
    expect(store.get(TA)?.flash).toBe('buy');
    vi.advanceTimersByTime(1);
    expect(store.get(TA)?.flash).toBeNull();
    expect(cb).toHaveBeenCalledTimes(2);
    store.dispose();
  });

  it('restarts the flash on a second trade and keeps counting flashSeq', () => {
    const store = new LiveStatsStore(250, 600);
    const s0 = withTxns(stats(), 0, 0, 1);
    store.seed(TA, s0);
    store.push(TA, withTxns(s0, 1, 0, 2));
    vi.advanceTimersByTime(250);
    vi.advanceTimersByTime(400);
    store.push(TA, withTxns(s0, 1, 1, 3));
    vi.advanceTimersByTime(250);
    expect(store.get(TA)).toMatchObject({ flash: 'sell', flashSeq: 2 });
    vi.advanceTimersByTime(400);
    expect(store.get(TA)?.flash).toBe('sell');
    vi.advanceTimersByTime(200);
    expect(store.get(TA)?.flash).toBeNull();
    store.dispose();
  });

  it('drops stale updates and does not let REST seeds overwrite newer WS data', () => {
    const store = new LiveStatsStore(250, 600);
    const s5 = withTxns(stats(), 1, 0, 5);
    store.seed(TA, s5);
    store.push(TA, withTxns(s5, 9, 0, 4));
    vi.advanceTimersByTime(250);
    expect(store.get(TA)?.stats.updatedAt).toBe(5);
    store.seed(TA, withTxns(s5, 0, 0, 3));
    expect(store.get(TA)?.stats.updatedAt).toBe(5);
    store.seed(TA, withTxns(s5, 2, 0, 6));
    expect(store.get(TA)).toMatchObject({ flash: null, flashSeq: 0 });
    store.dispose();
  });

  it('unsubscribes listeners', () => {
    const store = new LiveStatsStore(10, 10);
    const cb = vi.fn();
    const off = store.subscribe(TA, cb);
    off();
    store.push(TA, stats());
    vi.advanceTimersByTime(10);
    expect(cb).not.toHaveBeenCalled();
    store.dispose();
  });
});

describe('Batcher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('hands over everything pushed within the window in one call', () => {
    const onFlush = vi.fn();
    const b = new Batcher<number>(onFlush, 250);
    b.push(1);
    b.push(2);
    vi.advanceTimersByTime(249);
    expect(onFlush).not.toHaveBeenCalled();
    b.push(3);
    vi.advanceTimersByTime(1);
    expect(onFlush).toHaveBeenCalledExactlyOnceWith([1, 2, 3]);
    b.push(4);
    vi.advanceTimersByTime(250);
    expect(onFlush).toHaveBeenLastCalledWith([4]);
  });

  it('drops the buffer on dispose', () => {
    const onFlush = vi.fn();
    const b = new Batcher<number>(onFlush, 250);
    b.push(1);
    b.dispose();
    vi.advanceTimersByTime(500);
    expect(onFlush).not.toHaveBeenCalled();
  });
});

describe('board filters and the King of the Trench', () => {
  const none = new Set<string>();
  const f = (over: Partial<BoardFilters> = {}): BoardFilters => ({ ...DEFAULT_FILTERS, ...over });

  it('hides moderated coins and NSFW-reported ones unless the filter is off', () => {
    expect(visibleOnBoard(token(), f(), none)).toBe(true);
    expect(visibleOnBoard(token({ hidden: true }), f({ hideNsfw: false }), none)).toBe(false);
    expect(visibleOnBoard(token({ nsfwReports: 2 }), f(), none)).toBe(false);
    expect(visibleOnBoard(token({ nsfwReports: 2 }), f({ hideNsfw: false }), none)).toBe(true);
    expect(visibleOnBoard(token(), f(), new Set([TA]))).toBe(false);
  });

  it('applies min mcap and has-socials', () => {
    const t = token({ stats: stats({ mcapQuote: '5000.5' }) });
    expect(visibleOnBoard(t, f({ minMcap: '5000' }), none)).toBe(true);
    expect(visibleOnBoard(t, f({ minMcap: '5001' }), none)).toBe(false);
    expect(visibleOnBoard(t, f({ socials: true }), none)).toBe(false);
    expect(
      visibleOnBoard(token({ socials: { x: 'https://x.com/a' } }), f({ socials: true }), none),
    ).toBe(true);
  });

  it('crowns the active curve coin with the highest progress', () => {
    const now = 10 * 60 * 60 * 1000;
    const active = (ta: string, progressBps: number, over = {}) =>
      token({
        ta,
        createdAt: 0,
        stats: stats({
          ta,
          curve: curveState({ progressBps }),
          txns: { ...stats().txns, h6: { buys: 1, sells: 0 } },
        }),
        ...over,
      });
    const a = active('a', 4000);
    const b = active('b', 6000);
    const idle = token({
      ta: 'c',
      createdAt: 0,
      stats: stats({ ta: 'c', curve: curveState({ progressBps: 9000 }) }),
    });
    const fresh = token({
      ta: 'd',
      createdAt: now - 1000,
      stats: stats({ ta: 'd', curve: curveState({ progressBps: 7000 }) }),
    });
    const done = active('e', 9999, {
      stats: stats({ ta: 'e', curve: curveState({ progressBps: 10000, complete: true }) }),
    });
    const graduated = active('f', 9999, { status: 'graduated' });
    const hidden = active('g', 9500, { hidden: true });

    expect(pickKing([a, b, idle, done, graduated, hidden], now, f(), none)?.ta).toBe('b');
    expect(pickKing([a, b, fresh], now, f(), none)?.ta).toBe('d');
    expect(pickKing([idle, done], now, f(), none)).toBeNull();
    expect(pickKing([], now, f(), none)).toBeNull();
  });

  it('lays out one column on phones, two on tablets, three on desktop', () => {
    expect(columnsFor(375)).toBe(1);
    expect(columnsFor(679)).toBe(1);
    expect(columnsFor(680)).toBe(2);
    expect(columnsFor(1099)).toBe(2);
    expect(columnsFor(1100)).toBe(3);
  });
});

describe('router search params', () => {
  it('keeps only known non-default board tabs', () => {
    expect(parseBoardSearch({ tab: 'new' })).toEqual({ tab: 'new' });
    expect(parseBoardSearch({ tab: 'migrated' })).toEqual({ tab: 'migrated' });
    expect(parseBoardSearch({ tab: 'trending' })).toEqual({});
    expect(parseBoardSearch({ tab: '<script>' })).toEqual({});
    expect(parseBoardSearch({ tab: 3 })).toEqual({});
  });
  it('reads the post-deploy flag', () => {
    expect(parseTokenSearch({ deployed: 1 })).toEqual({ deployed: 1 });
    expect(parseTokenSearch({ deployed: '1' })).toEqual({ deployed: 1 });
    expect(parseTokenSearch({ deployed: 'yes' })).toEqual({});
    expect(parseTokenSearch({})).toEqual({});
  });
});

describe('square crop', () => {
  it('fills the viewport with the shorter side at zoom 1', () => {
    expect(cropRect(1000, 500, 1, 250, 0, 0)).toEqual({ sx: 250, sy: 0, size: 500 });
    expect(cropRect(400, 400, 1, 200, 0, 0)).toEqual({ sx: 0, sy: 0, size: 400 });
  });
  it('zooms around the centre and pans opposite to the drag', () => {
    expect(cropRect(400, 400, 2, 200, 0, 0)).toEqual({ sx: 100, sy: 100, size: 200 });
    // image dragged right/down by 50 viewport px = 100 source px at scale 0.5 * 2 = 1
    expect(cropRect(400, 400, 2, 200, 50, 50)).toEqual({ sx: 50, sy: 50, size: 200 });
  });
  it('never leaves the image, whatever the pan or zoom', () => {
    const r = cropRect(1000, 500, 1, 250, 10_000, -10_000);
    expect(r).toEqual({ sx: 0, sy: 0, size: 500 });
    const z = cropRect(800, 600, 99, 300, 0, 0);
    expect(z.size).toBe(150);
    expect(z.sx + z.size).toBeLessThanOrEqual(800);
    expect(cropRect(800, 600, 0.2, 300, 0, 0).size).toBe(600);
  });
  it('clamps pan offsets to the covered area', () => {
    expect(maxOffset(1000, 500, 1, 250)).toEqual({ x: 125, y: 0 });
    expect(clampOffset(1000, 500, 1, 250, 500, 40)).toEqual({ dx: 125, dy: 0 });
    expect(clampOffset(1000, 500, 1, 250, -500, -40)).toEqual({ dx: -125, dy: -0 });
  });
  it('accepts only the upload types and sizes of POST /media', () => {
    for (const type of ACCEPTED_TYPES) expect(checkImageFile({ type, size: 1 })).toBeNull();
    expect(checkImageFile({ type: 'image/svg+xml', size: 1 })).toBe('Use PNG, JPEG, WebP or GIF');
    expect(checkImageFile({ type: 'image/png', size: MAX_UPLOAD_BYTES + 1 })).toBe(
      'Image is over 2 MB',
    );
    expect(checkImageFile({ type: 'image/gif', size: MAX_UPLOAD_BYTES + 1 })).toBeNull();
    expect(checkImageFile({ type: 'image/gif', size: MAX_GIF_BYTES + 1 })).toBe(
      'Image is over 4 MB',
    );
  });
});

describe('lookalike check', () => {
  const verified = [{ ta: null, symbol: 'DEGEN', name: 'Degen' }];
  it('folds digits and Cyrillic or Greek homoglyphs into Latin', () => {
    expect(skeleton('D3G3N')).toBe('DEGEN');
    expect(skeleton('D\u0415G\u0415N')).toBe('DEGEN');
    expect(skeleton('\u0394EGEN')).toBe('EGEN');
    expect(skeleton('D\u0435g\u0435n coin')).toBe('DEGENCOIN');
    expect(skeleton('ＤＥＧＥＮ')).toBe('DEGEN');
  });
  it('flags imitations of verified tickers and names', () => {
    const coin = (symbol: string, name: string) => ({ ta: TA, symbol, name, verified: false });
    expect(findLookalike(coin('D3GEN', 'Whatever'), verified)).toEqual({
      ref: verified[0],
      field: 'symbol',
    });
    expect(findLookalike(coin('XYZ', 'D\u0415G\u0415N'), verified)?.field).toBe('name');
    expect(findLookalike(coin('RAT', 'Trench Rat'), verified)).toBeNull();
  });
  it('never flags the verified coin itself or very short skeletons', () => {
    expect(
      findLookalike({ ta: null, symbol: 'DEGEN', name: 'Degen', verified: true }, verified),
    ).toBeNull();
    const short = [{ ta: 'x', symbol: 'A', name: 'A' }];
    expect(findLookalike({ ta: TA, symbol: 'A', name: 'A', verified: false }, short)).toBeNull();
    const same = [{ ta: TA, symbol: 'RAT', name: 'Trench Rat' }];
    expect(
      findLookalike({ ta: TA, symbol: 'RAT', name: 'Trench Rat', verified: false }, same),
    ).toBeNull();
  });
});

describe('thread', () => {
  it('nests replies one level under their root and sorts roots newest first', () => {
    const list = [
      comment({ id: '1', createdAt: 10 }),
      comment({ id: '2', createdAt: 20, likes: 5 }),
      comment({ id: '3', createdAt: 30, parentId: '1' }),
      comment({ id: '4', createdAt: 25, parentId: '1' }),
      comment({ id: '5', createdAt: 40, parentId: '99' }),
    ];
    const nodes = buildThread(list, 'new');
    expect(nodes.map((n) => n.comment.id)).toEqual(['5', '2', '1']);
    expect(nodes[2]!.replies.map((c) => c.id)).toEqual(['4', '3']);
    expect(buildThread(list, 'top').map((n) => n.comment.id)).toEqual(['2', '5', '1']);
  });
  it('orders same-time roots by numeric id', () => {
    const list = [comment({ id: '9' }), comment({ id: '10' }), comment({ id: '100' })];
    expect(buildThread(list, 'new').map((n) => n.comment.id)).toEqual(['100', '10', '9']);
  });
  it('answers a reply on its root', () => {
    expect(replyParent(comment({ id: '7' }))).toBe('7');
    expect(replyParent(comment({ id: '8', parentId: '7' }))).toBe('7');
  });
  it('shows holder shares for people, not module accounts', () => {
    const shares = holderShares([
      { address: 'curve', name: null, balance: '1', pct: '80', tags: ['curve'] },
      { address: 'pool', name: null, balance: '1', pct: '10', tags: ['pool'] },
      { address: CREATOR, name: null, balance: '1', pct: '2.5', tags: ['creator'] },
      { address: 'bob', name: null, balance: '1', pct: '1.1', tags: [] },
    ]);
    expect([...shares]).toEqual([
      [CREATOR, '2.5'],
      ['bob', '1.1'],
    ]);
  });
});

describe('share on X', () => {
  it('posts the canonical coin link and a testnet disclaimer', () => {
    const url = new URL(shareOnXUrl({ ta: TA, symbol: 'RAT', name: 'Trench & Rat' }));
    expect(`${url.origin}${url.pathname}`).toBe(X_INTENT_URL);
    expect(url.searchParams.get('url')).toBe(links().pump.token(TA));
    expect(url.searchParams.get('text')).toContain('$RAT (Trench & Rat)');
    expect(url.searchParams.get('text')).toContain('no value');
  });
});

describe('humanizeError', () => {
  it('uses the chain texts for curve math refusals', () => {
    expect(humanizeError(new MathError('ErrSlippage', 'x'))).toEqual({
      title: 'Price moved',
      hint: 'Increase slippage or retry',
    });
    expect(humanizeError(new MathError('ErrSomethingNew', 'raw'))).toEqual({
      title: 'Something New',
      hint: 'raw',
    });
  });
  it('maps wallet, API and validation errors', () => {
    expect(humanizeError(new WalletError('REJECTED', 'no')).title).toBe('Request rejected');
    expect(humanizeError(new ApiError(401, 'UNAUTHORIZED', 'x')).title).toBe('Sign in first');
    expect(humanizeError(new ApiError(503, 'UPSTREAM', 'down'))).toEqual({
      title: 'Service unavailable',
      hint: 'down',
    });
    expect(
      humanizeError(new ValidationError('bad', [{ path: 'a', message: 'Too long' }])).hint,
    ).toBe('Too long');
    expect(humanizeError(new DOMException('x', 'AbortError')).title).toBe('Cancelled');
    expect(humanizeError('weird')).toEqual({ title: 'Something went wrong', hint: null });
  });
  it('joins title and hint in one line', () => {
    expect(errorLine(new MathError('ErrSlippage', 'x'))).toBe(
      'Price moved. Increase slippage or retry',
    );
    expect(errorLine(new DOMException('x', 'AbortError'))).toBe('Cancelled');
  });
});

describe('shouldIntercept', () => {
  const origin = 'http://127.0.0.1:3003';
  const click = {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
  };
  const a = (href: string, attrs: Record<string, string> = {}) => {
    const el = document.createElement('a');
    el.setAttribute('href', href);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  it('routes plain same-origin clicks through the router', () => {
    expect(shouldIntercept(click, a(`${origin}/create`), origin)).toBe(true);
  });
  it('leaves modified clicks, targets, downloads, hashes and other origins to the browser', () => {
    expect(shouldIntercept({ ...click, metaKey: true }, a(`${origin}/x`), origin)).toBe(false);
    expect(shouldIntercept({ ...click, button: 1 }, a(`${origin}/x`), origin)).toBe(false);
    expect(shouldIntercept({ ...click, defaultPrevented: true }, a(`${origin}/x`), origin)).toBe(
      false,
    );
    expect(shouldIntercept(click, a(`${origin}/x`, { target: '_blank' }), origin)).toBe(false);
    expect(shouldIntercept(click, a(`${origin}/x`, { download: '' }), origin)).toBe(false);
    expect(shouldIntercept(click, a(`${origin}/x`, { 'data-reload': '' }), origin)).toBe(false);
    expect(shouldIntercept(click, a('#connect'), origin)).toBe(false);
    expect(shouldIntercept(click, a('https://x.com/intent/post'), origin)).toBe(false);
  });
});
