/** Pure helpers of the functions and the UI: links, post URLs, badge criteria, env, launch params. */
import { APP_URLS, BRAND, CHAIN, DENOM } from '@degen/config';
import { QuestsError } from '@degen/sdk';
import { describe, expect, it } from 'vitest';
import { evaluate } from '../netlify/lib/badges.ts';
import {
  fill,
  nextUtcMidnight,
  refLink,
  resolveAction,
  stateOf,
  type QuestRow,
} from '../netlify/lib/catalog.ts';
import { missingBadges, missingCore, readEnv } from '../netlify/lib/env.ts';
import { parsePostLink, sameHandle } from '../netlify/lib/xlink.ts';
import { cleanUrl, readLaunch, xStartUrl } from '../src/lib/launch.ts';
import { clearRef, normalizeRef, readRef, storeRef } from '../src/lib/ref.ts';
import { errorText, formatCountdown, xResultText } from '../src/lib/words.ts';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const quest = (over: Partial<QuestRow>): QuestRow =>
  ({
    id: 'q',
    season_id: 's1',
    grp: 'G',
    kind: 'launch_token',
    title: 't',
    description: 'd',
    action_url: '',
    params: {},
    reward: 10,
    verification: 'onchain',
    repeatable: false,
    cooldown_h: 0,
    min_wait_sec: 0,
    active: true,
    sort: 0,
    app: '',
    ...over,
  }) as QuestRow;

const ctx = {
  env: 'local' as const,
  now: Date.UTC(2026, 11, 14, 10),
  refCode: 'abc123',
  held: false,
  checkedInToday: false,
};

describe('catalog', () => {
  it('fills the display denom and the codename from @degen/config', () => {
    expect(fill('Get test {display} for .{codename}')).toBe(
      `Get test ${DENOM.display} for .${CHAIN.codename}`,
    );
  });

  it('builds canonical app links with ?ref=quests', () => {
    const r = resolveAction('app:pump/create', 'local', null);
    expect(r).toEqual({
      available: true,
      url: `${APP_URLS.local.pump.replace(/\/+$/, '')}/create?ref=quests`,
    });
    expect(resolveAction('app:docs/validators/run-a-validator/', 'testnet', null).url).toContain(
      '/validators/run-a-validator/?ref=quests',
    );
    expect(resolveAction('app:nope', 'local', null).available).toBe(false);
    expect(resolveAction('app:pump/../<x>', 'local', null).available).toBe(false);
  });

  it('routes inside the app, X intents and placeholders', () => {
    expect(resolveAction('quests:referrals', 'local', null)).toEqual({
      available: true,
      url: '/referrals',
    });
    expect(resolveAction('quests:../x', 'local', null).available).toBe(false);
    expect(resolveAction('x:repost:123', 'local', null).url).toBe(
      'https://x.com/intent/retweet?tweet_id=123',
    );
    expect(resolveAction('x:repost:abc', 'local', null).available).toBe(false);
    // a `<handle>` / `<group>` placeholder in chain.json hides its quest; a real handle opens the intent
    const xHandle = BRAND.x.includes('<') ? null : BRAND.x.replace(/\/+$/, '').split('/').pop();
    const follow = resolveAction('x:follow', 'local', null);
    expect(follow.available).toBe(xHandle !== null);
    if (xHandle) expect(follow.url).toBe(`https://x.com/intent/follow?screen_name=${xHandle}`);
    expect(resolveAction('brand:telegram', 'local', null).available).toBe(
      !BRAND.telegram.includes('<'),
    );
    expect(resolveAction('http://insecure.example', 'local', null).available).toBe(false);
    expect(resolveAction('javascript:alert(1)', 'local', null).available).toBe(false);
    expect(resolveAction('', 'local', null)).toEqual({ available: true, url: null });
  });

  it('puts the referral link into the quote intent', () => {
    const r = resolveAction('x:quote', 'testnet', 'abc123');
    const url = new URL(r.url!);
    expect(url.origin + url.pathname).toBe('https://x.com/intent/tweet');
    expect(url.searchParams.get('url')).toBe(refLink('testnet', 'abc123'));
    expect(refLink('testnet', 'abc123')).toBe(
      `${APP_URLS.testnet.quests.replace(/\/+$/, '')}/?ref=abc123`,
    );
  });

  it('derives the card state on the server', () => {
    const opened = new Date(ctx.now - 5_000);
    expect(stateOf(quest({}), undefined, ctx)).toEqual({ state: 'todo', readyAt: null });
    expect(stateOf(quest({}), { count: 1 } as never, ctx).state).toBe('done');
    expect(stateOf(quest({}), undefined, { ...ctx, held: true }).state).toBe('review');
    expect(stateOf(quest({}), { count: 0, progress: 2, target: 5 } as never, ctx).state).toBe(
      'progress',
    );
    const timer = stateOf(
      quest({ verification: 'timer', min_wait_sec: 20 }),
      { count: 0, opened_at: opened } as never,
      ctx,
    );
    expect(timer).toEqual({ state: 'open', readyAt: opened.getTime() + 20_000 });
    expect(
      stateOf(quest({ verification: 'daily' }), undefined, { ...ctx, checkedInToday: true }),
    ).toEqual({
      state: 'done',
      readyAt: nextUtcMidnight(ctx.now),
    });
    expect(nextUtcMidnight(ctx.now)).toBe(Date.UTC(2026, 11, 15));
    expect(stateOf(quest({ verification: 'invite' }), { count: 2 } as never, ctx).state).toBe(
      'progress',
    );
    const cd = stateOf(
      quest({ repeatable: true, cooldown_h: 24 }),
      { count: 1, completed_at: new Date(ctx.now - 3_600_000) } as never,
      ctx,
    );
    expect(cd).toEqual({ state: 'cooldown', readyAt: ctx.now - 3_600_000 + 24 * 3_600_000 });
  });
});

describe('post links', () => {
  it('accepts x.com and twitter.com status links and canonicalizes them', () => {
    expect(parsePostLink('https://twitter.com/Trench_1/status/123?s=20')).toEqual({
      handle: 'Trench_1',
      statusId: '123',
      url: 'https://x.com/Trench_1/status/123',
    });
    expect(parsePostLink('https://mobile.x.com/a/statuses/9/')?.url).toBe(
      'https://x.com/a/status/9',
    );
  });

  it('rejects other hosts, schemes and shapes', () => {
    for (const bad of [
      'http://x.com/a/status/1',
      'https://x.com.evil.example/a/status/1',
      'https://user:pw@x.com/a/status/1',
      'https://x.com:444/a/status/1',
      'https://x.com/a/likes/1',
      'https://x.com/this_handle_is_too_long/status/1',
      'not a url',
      42,
      `https://x.com/a/status/${'1'.repeat(400)}`,
    ])
      expect(parsePostLink(bad)).toBeNull();
    expect(sameHandle('Trench', 'tRENCH')).toBe(true);
  });
});

describe('badge criteria', () => {
  const facts = { onchain: 3, points: 500, referrals: 1, streak: 7, quests: ['a', 'b'] };
  it('checks every key against the facts', () => {
    const r = evaluate({ onchain: 3, referrals: 3, streak: 7, quests: ['a', 'c'] }, facts);
    expect(r.map((c) => [c.key, c.have, c.need, c.ok])).toEqual([
      ['onchain', 3, 3, true],
      ['referrals', 1, 3, false],
      ['streak', 7, 7, true],
      ['quests', 1, 2, false],
    ]);
  });
  it('never passes unknown keys or bad values', () => {
    expect(evaluate({ mystery: 0 }, facts)[0]?.ok).toBe(false);
    expect(evaluate({ onchain: 'lots' }, facts)[0]?.ok).toBe(false);
    expect(evaluate({ quests: [] }, facts)[0]?.ok).toBe(false);
  });
});

describe('env', () => {
  it('reports what is missing and rejects short secrets', () => {
    const e = readEnv({ DEGEN_ENV: 'testnet' });
    expect(e.env).toBe('testnet');
    expect(missingCore(e)).toEqual(['SUPABASE_DB_URL', 'SESSION_SECRET', 'INTERNAL_TOKEN']);
    expect(missingBadges(e)).toContain('BADGE_MINTER_MNEMONIC');
    expect(() => readEnv({ SESSION_SECRET: 'short' })).toThrow(/32/);
    expect(() => readEnv({ INTERNAL_TOKEN: 'short' })).toThrow(/24/);
    expect(readEnv({ INDEXER_URL: 'https://api.example/v1/whatever' }).indexerUrl).toBe(
      'https://api.example',
    );
    expect(
      readEnv({ ALLOWED_ORIGINS: 'https://a.example/x, https://b.example' }).allowedOrigins,
    ).toEqual(['https://a.example', 'https://b.example']);
  });
});

describe('ui helpers', () => {
  it('keeps a valid referral code until it is cleared', () => {
    const s = memoryStorage();
    expect(normalizeRef(' ABC123 ')).toBe('abc123');
    expect(normalizeRef('bad code!')).toBeNull();
    expect(storeRef('nope', s)).toBeNull();
    expect(readRef(s)).toBeNull();
    expect(storeRef('Abc123', s)).toBe('abc123');
    expect(readRef(s)).toBe('abc123');
    clearRef(s);
    expect(readRef(s)).toBeNull();
  });

  it('reads launch params once and strips them from the URL', () => {
    expect(readLaunch('?ref=ABC123&x=linked')).toEqual({
      ref: 'abc123',
      x: { result: 'linked', reason: null },
    });
    expect(readLaunch('?x=error&reason=taken').x).toEqual({ result: 'error', reason: 'taken' });
    expect(cleanUrl('https://q.example/?ref=abc123&x=linked&reason=r&keep=1#h')).toBe(
      'https://q.example/?keep=1',
    );
    expect(xStartUrl('https://api.example/v1/auth/x/start', 'https://q.example/')).toBe(
      'https://api.example/v1/auth/x/start?return=https%3A%2F%2Fq.example%2F',
    );
  });

  it('formats countdowns and refusals in plain words', () => {
    expect(formatCountdown(9_000)).toBe('0:09');
    expect(formatCountdown(65_000)).toBe('1:05');
    expect(formatCountdown(3_600_000 + 61_000)).toBe('1:01:01');
    expect(formatCountdown(2 * 86_400_000 + 1000)).toBe('2d 00:00:01');
    expect(formatCountdown(-5)).toBe('0:00');
    expect(errorText(new QuestsError(403, 'FORBIDDEN', 'x', 'REVIEW'))).toMatch(/manual review/);
    expect(errorText(new QuestsError(500, 'INTERNAL', 'boom'))).toMatch(/server/);
    expect(xResultText('linked', null)).toEqual({ ok: true, text: 'X linked.' });
    expect(xResultText('error', 'taken').ok).toBe(false);
  });
});
