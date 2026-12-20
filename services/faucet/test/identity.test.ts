import { signSession } from '@degen/service-shared';
import { toBech32, type FetchLike } from '@degen/sdk';
import { describe, expect, it } from 'vitest';
import { createIdentity, mockX } from '../src/identity.ts';

const SECRET = 's'.repeat(40);
const TOKEN = 't'.repeat(30);
const ADDR = toBech32(new Uint8Array(20).fill(7));
const API = 'http://api.test';

interface Seen {
  url: string;
  auth: string | null;
}

function fakeFetch(routes: Record<string, { status: number; body: unknown }>, seen: Seen[] = []) {
  const f: FetchLike = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    seen.push({ url, auth: headers.get('authorization') });
    const path = url.slice(API.length);
    const r = routes[path] ?? { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } };
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return f;
}

const base = {
  sessionSecret: SECRET,
  apiUrl: API,
  internalToken: TOKEN,
  mockX: false,
  requireX: true,
};

const metaPath = `/v1/internal/address/${ADDR}/meta`;
const reversePath = `/v1/names/reverse/${ADDR}`;

describe('identity.session', () => {
  const id = createIdentity(base, { redis: null, fetch: fakeFetch({}) });

  it('reads the address from a valid cookie', async () => {
    const v = signSession({ addr: ADDR, exp: Date.now() + 60_000 }, SECRET);
    expect(await id.session(`other=1; degen_session=${v}`)).toBe(ADDR);
  });

  it('rejects expired, forged and missing cookies', async () => {
    const expired = signSession({ addr: ADDR, exp: Date.now() - 1 }, SECRET);
    const forged = signSession({ addr: ADDR, exp: Date.now() + 60_000 }, 'x'.repeat(40));
    expect(await id.session(`degen_session=${expired}`)).toBeNull();
    expect(await id.session(`degen_session=${forged}`)).toBeNull();
    expect(await id.session(undefined)).toBeNull();
  });

  it('is signed out without SESSION_SECRET', async () => {
    const off = createIdentity({ ...base, sessionSecret: null }, { redis: null });
    const v = signSession({ addr: ADDR, exp: Date.now() + 60_000 }, SECRET);
    expect(await off.session(`degen_session=${v}`)).toBeNull();
  });
});

describe('identity.signals', () => {
  const name = {
    name: 'trench',
    owner: ADDR,
    expiresAt: Date.now() + 86_400_000,
    inGrace: false,
    primaryFor: ADDR,
    records: {},
  };

  it('takes X and txCount from the internal meta with the bearer token', async () => {
    const seen: Seen[] = [];
    const id = createIdentity(base, {
      redis: null,
      fetch: fakeFetch(
        {
          [metaPath]: {
            status: 200,
            body: {
              txCount: 7,
              xLinked: true,
              x: { id: '42', handle: 'ops', createdAt: 1_600_000_000_000, followers: 3 },
            },
          },
          [reversePath]: { status: 200, body: name },
        },
        seen,
      ),
    });
    const s = await id.signals(ADDR);
    expect(s).toEqual({
      x: { id: '42', handle: 'ops', createdAt: 1_600_000_000_000 },
      txCount: 7,
      hasPrimaryName: true,
    });
    expect(seen.find((r) => r.url.endsWith('/meta'))?.auth).toBe(`Bearer ${TOKEN}`);
  });

  it('gives no name bonus for an expired or foreign primary record', async () => {
    for (const record of [
      { ...name, inGrace: true },
      { ...name, expiresAt: Date.now() - 1 },
      { ...name, primaryFor: null },
    ]) {
      const id = createIdentity(base, {
        redis: null,
        fetch: fakeFetch({
          [metaPath]: { status: 200, body: { txCount: 0, xLinked: false, x: null } },
          [reversePath]: { status: 200, body: record },
        }),
      });
      expect((await id.signals(ADDR)).hasPrimaryName).toBe(false);
    }
  });

  it('fails loudly when the internal API refuses the token', async () => {
    const id = createIdentity(base, {
      redis: null,
      fetch: fakeFetch({ [metaPath]: { status: 403, body: { error: { code: 'FORBIDDEN' } } } }),
    });
    await expect(id.signals(ADDR)).rejects.toThrow(/INTERNAL_TOKEN/);
  });

  it('simulates an old X account with FAUCET_MOCK_X', async () => {
    const id = createIdentity(
      { ...base, internalToken: null, mockX: true },
      { redis: null, fetch: fakeFetch({}) },
    );
    const s = await id.signals(ADDR);
    expect(s.x?.id).toBe(`mock:${ADDR}`);
    expect(s.x!.createdAt!).toBeLessThan(Date.now() - 300 * 86_400_000);
    expect(s.txCount).toBe(0);
    expect(mockX(ADDR).handle).toBe(`mock_${ADDR.slice(-6)}`);
  });
});
