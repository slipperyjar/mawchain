import { describe, expect, it } from 'vitest';
import { DegenWaitlist, WAITLIST_AVATAR_MAX_BYTES, WaitlistError } from '../src/waitlist.ts';

type Call = { url: string; init?: RequestInit };

function fake(handler: (url: string, init?: RequestInit) => Response) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetch };
}

describe('DegenWaitlist (02 §3.3)', () => {
  it('defaults to the waitlist site origin + /api of the env', () => {
    expect(new DegenWaitlist({ env: 'local' }).baseUrl).toBe('http://localhost:3013/api');
    expect(new DegenWaitlist({ env: 'testnet' }).baseUrl).toMatch(
      /^https:\/\/waitlist\.[^/]+\/api$/,
    );
    expect(new DegenWaitlist({ baseUrl: 'http://127.0.0.1:3013/api/' }).baseUrl).toBe(
      'http://127.0.0.1:3013/api',
    );
  });

  it('sends the cookie and only the intent', async () => {
    const f = fake((url) =>
      url.endsWith('/delete') || url.endsWith('/logout')
        ? new Response(null, { status: 204 })
        : Response.json({ ok: true }),
    );
    const w = new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: f.fetch });
    expect(w.xSignInUrl()).toBe('https://w.example/api/auth/x/start');
    await w.startXSignIn({ turnstileToken: 'tok' });
    await w.startXSignIn();
    await w.setEmail('a@b.example');
    await w.setEmail(null);
    await w.deleteMe();
    await w.logout();
    expect(f.calls.map((c) => [c.init?.method, c.url, c.init?.body])).toEqual([
      ['POST', 'https://w.example/api/auth/x/start', '{"turnstileToken":"tok"}'],
      ['POST', 'https://w.example/api/auth/x/start', '{}'],
      ['PUT', 'https://w.example/api/me/email', '{"email":"a@b.example"}'],
      ['PUT', 'https://w.example/api/me/email', '{"email":null}'],
      ['POST', 'https://w.example/api/me/delete', '{"confirm":true}'],
      ['POST', 'https://w.example/api/auth/logout', '{}'],
    ]);
    expect(f.calls.every((c) => c.init?.credentials === 'include')).toBe(true);
  });

  it('refuses a 2xx answer that is not JSON', async () => {
    const f = fake(
      () =>
        new Response('<!doctype html><title>x</title>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );
    const err = await new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: f.fetch })
      .state()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WaitlistError);
    expect(err).toMatchObject({ status: 502, code: 'BAD_RESPONSE' });
  });

  it('reads the state with GET', async () => {
    const f = fake(() => Response.json({ total: 0 }));
    const w = new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: f.fetch });
    await w.state();
    expect(f.calls.map((c) => [c.init?.method ?? 'GET', c.url])).toEqual([
      ['GET', 'https://w.example/api/state'],
    ]);
  });

  it('fetches the avatar with the cookie, null on 404, refuses non-images and huge files', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const ok = fake(() => new Response(png, { headers: { 'content-type': 'image/png' } }));
    const w = new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: ok.fetch });
    const blob = await w.avatar();
    expect(blob?.size).toBe(png.length);
    expect(blob?.type).toBe('image/png');
    expect(ok.calls[0]?.url).toBe('https://w.example/api/me/avatar');
    expect(ok.calls[0]?.init?.credentials).toBe('include');

    const none = fake(() =>
      Response.json(
        { error: { code: 'NOT_FOUND', message: 'none', reason: 'NO_AVATAR', retryAt: null } },
        { status: 404 },
      ),
    );
    expect(
      await new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: none.fetch }).avatar(),
    ).toBeNull();

    const html = fake(() => new Response('<html>', { headers: { 'content-type': 'text/html' } }));
    await expect(
      new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: html.fetch }).avatar(),
    ).rejects.toBeInstanceOf(WaitlistError);

    const big = fake(
      () =>
        new Response(new Uint8Array(WAITLIST_AVATAR_MAX_BYTES + 1), {
          headers: { 'content-type': 'image/jpeg' },
        }),
    );
    await expect(
      new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: big.fetch }).avatar(),
    ).rejects.toMatchObject({ status: 502 });

    const out = fake(() =>
      Response.json(
        {
          error: { code: 'UNAUTHORIZED', message: 'Sign in', reason: 'NO_SESSION', retryAt: null },
        },
        { status: 401 },
      ),
    );
    await expect(
      new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: out.fetch }).avatar(),
    ).rejects.toMatchObject({ status: 401, reason: 'NO_SESSION' });
  });

  it('maps refusals to WaitlistError with reason and retryAt', async () => {
    const f = fake(() =>
      Response.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Slow down',
            reason: 'RATE_LIMITED',
            retryAt: 1234,
          },
        },
        { status: 429 },
      ),
    );
    const w = new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: f.fetch, retries: 0 });
    const err = await w.startXSignIn().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WaitlistError);
    expect(err).toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      reason: 'RATE_LIMITED',
      retryAt: 1234,
    });

    const unknown = fake(() =>
      Response.json({ error: { code: 'X', message: 'm', reason: 'SOMETHING' } }, { status: 403 }),
    );
    const w2 = new DegenWaitlist({ baseUrl: 'https://w.example/api', fetch: unknown.fetch });
    await expect(w2.setEmail(null)).rejects.toMatchObject({ reason: null, retryAt: null });

    const bare = fake(() => new Response('oops', { status: 502 }));
    const w3 = new DegenWaitlist({
      baseUrl: 'https://w.example/api',
      fetch: bare.fetch,
      retries: 0,
    });
    await expect(w3.state()).rejects.toMatchObject({ status: 502, code: 'INTERNAL' });
  });
});
