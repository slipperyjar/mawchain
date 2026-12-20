import { describe, expect, it } from 'vitest';
import { DegenQuests, QuestsError } from '../src/quests.ts';

type Call = { url: string; init?: RequestInit };

function fake(handler: (url: string, init?: RequestInit) => Response) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetch };
}

describe('DegenQuests (02 §3.2)', () => {
  it('defaults to the quests app origin + /api of the env', () => {
    expect(new DegenQuests({ env: 'local' }).baseUrl).toBe('http://localhost:3010/api');
    expect(new DegenQuests({ env: 'testnet' }).baseUrl).toMatch(/^https:\/\/quests\.[^/]+\/api$/);
    expect(new DegenQuests({ baseUrl: 'http://127.0.0.1:3010/api/' }).baseUrl).toBe(
      'http://127.0.0.1:3010/api',
    );
  });

  it('sends the cookie and only the intent', async () => {
    const f = fake(() => Response.json({ outcome: 'credited', credited: 200 }));
    const q = new DegenQuests({ baseUrl: 'https://q.example/api', fetch: f.fetch });
    await q.verify('s1-deploy-coin');
    await q.verify('s1-quote-ref', { url: 'https://x.com/a/status/1' });
    await q.join('abc12345');
    await q.join(null);
    await q.open('s1-follow-x');
    await q.claimBadge('s1-recruit');
    expect(f.calls.map((c) => [c.init?.method, c.url, c.init?.body])).toEqual([
      ['POST', 'https://q.example/api/quests/s1-deploy-coin/verify', '{}'],
      [
        'POST',
        'https://q.example/api/quests/s1-quote-ref/verify',
        '{"url":"https://x.com/a/status/1"}',
      ],
      ['POST', 'https://q.example/api/profile', '{"ref":"abc12345"}'],
      ['POST', 'https://q.example/api/profile', '{}'],
      ['POST', 'https://q.example/api/quests/s1-follow-x/open', '{}'],
      ['POST', 'https://q.example/api/badges/s1-recruit/claim', '{}'],
    ]);
    expect(f.calls.every((c) => c.init?.credentials === 'include')).toBe(true);
  });

  it('refuses a 2xx answer that is not JSON (an HTML fallback page)', async () => {
    const f = fake(
      () =>
        new Response('<!doctype html><title>Quests</title>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );
    const q = new DegenQuests({ baseUrl: 'https://q.example/api', fetch: f.fetch });
    const err = await q.state().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QuestsError);
    expect(err).toMatchObject({ status: 502, code: 'BAD_RESPONSE' });
    expect((err as Error).message).toContain('/state');
    // An empty 2xx body (204) is still a success.
    const empty = fake(() => new Response(null, { status: 204 }));
    await expect(
      new DegenQuests({ baseUrl: 'https://q.example/api', fetch: empty.fetch }).claimBadge('b'),
    ).resolves.toBeNull();
  });

  it('reads with GET and passes the leaderboard limit', async () => {
    const f = fake(() => Response.json({ season: null, rows: [], me: null }));
    const q = new DegenQuests({ baseUrl: 'https://q.example/api', fetch: f.fetch });
    await q.leaderboard(50);
    await q.state();
    await q.referrals();
    await q.badges();
    expect(f.calls.map((c) => c.url)).toEqual([
      'https://q.example/api/leaderboard?limit=50',
      'https://q.example/api/state',
      'https://q.example/api/referrals',
      'https://q.example/api/badges',
    ]);
  });

  it('turns error bodies into QuestsError with reason and retryAt', async () => {
    const f = fake(() =>
      Response.json(
        { error: { code: 'CONFLICT', reason: 'WAIT', message: 'Not yet', retryAt: 1234 } },
        { status: 409 },
      ),
    );
    const q = new DegenQuests({ baseUrl: 'https://q.example/api', fetch: f.fetch });
    const e = await q.verify('s1-follow-x').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(QuestsError);
    expect(e).toMatchObject({ status: 409, code: 'CONFLICT', reason: 'WAIT', retryAt: 1234 });
  });

  it('drops unknown reasons and never retries a POST', async () => {
    const f = fake(() =>
      Response.json(
        { error: { code: 'INTERNAL', reason: 'SOMETHING', message: 'x' } },
        { status: 503 },
      ),
    );
    const q = new DegenQuests({ baseUrl: 'https://q.example/api', fetch: f.fetch });
    const e = (await q.checkIn().catch((x: unknown) => x)) as QuestsError;
    expect(e.reason).toBeNull();
    expect(e.status).toBe(503);
    expect(f.calls).toHaveLength(1);
  });
});
