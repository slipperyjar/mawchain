import type { FaucetClaim } from '@degen/types';
import { describe, expect, it } from 'vitest';
import { DegenFaucet, FaucetError } from '../src/faucet.ts';
import { TimeoutError } from '../src/errors.ts';

const ADDR = 'maw1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqnrql8a';

function claim(over: Partial<FaucetClaim> = {}): FaucetClaim {
  return {
    id: 'c1',
    address: ADDR,
    amount: '1000000000',
    bonus: false,
    status: 'queued',
    txHash: null,
    height: null,
    error: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

type Call = { url: string; init?: RequestInit };

function fake(handler: (url: string, init?: RequestInit) => Response) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetch };
}

describe('DegenFaucet (02 §3.1)', () => {
  it('defaults to the faucet app origin + /api of the env', () => {
    expect(new DegenFaucet({ env: 'local' }).baseUrl).toBe('http://localhost:3009/api');
    expect(new DegenFaucet({ env: 'testnet' }).baseUrl).toMatch(/^https:\/\/faucet\.[^/]+\/api$/);
    expect(new DegenFaucet({ baseUrl: 'http://127.0.0.1:8090/api/' }).baseUrl).toBe(
      'http://127.0.0.1:8090/api',
    );
  });

  it('refuses a 2xx answer that is not JSON', async () => {
    const f = fake(
      () =>
        new Response('<!doctype html><title>x</title>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );
    const err = await new DegenFaucet({ baseUrl: 'https://f.example/api', fetch: f.fetch })
      .status()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FaucetError);
    expect(err).toMatchObject({ status: 502, code: 'BAD_RESPONSE' });
  });

  it('sends the cookie, posts only the intent and parses the claim', async () => {
    const f = fake(() => Response.json(claim(), { status: 202 }));
    const faucet = new DegenFaucet({ baseUrl: 'https://f.example/api', fetch: f.fetch });
    const c = await faucet.claim({ address: ADDR, turnstileToken: 'tok' });
    expect(c.status).toBe('queued');
    expect(f.calls[0]!.url).toBe('https://f.example/api/claim');
    expect(f.calls[0]!.init?.method).toBe('POST');
    expect(f.calls[0]!.init?.credentials).toBe('include');
    expect(JSON.parse(String(f.calls[0]!.init?.body))).toEqual({
      address: ADDR,
      turnstileToken: 'tok',
    });
  });

  it('turns error bodies into FaucetError with reason and retryAt', async () => {
    const f = fake(() =>
      Response.json(
        {
          error: {
            code: 'RATE_LIMITED',
            reason: 'COOLDOWN',
            message: 'One claim per 24 h',
            retryAt: 1765190000000,
          },
        },
        { status: 429, headers: { 'retry-after': '60' } },
      ),
    );
    const faucet = new DegenFaucet({ baseUrl: 'https://f.example/api', fetch: f.fetch });
    const err = await faucet.claim({ address: ADDR, turnstileToken: 't' }).catch((e) => e);
    expect(err).toBeInstanceOf(FaucetError);
    expect(err).toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      reason: 'COOLDOWN',
      retryAt: 1765190000000,
      message: 'One claim per 24 h',
    });
    // a POST is never retried: the claim must not be sent twice
    expect(f.calls).toHaveLength(1);
  });

  it('drops unknown reasons instead of trusting them', async () => {
    const f = fake(() =>
      Response.json(
        { error: { code: 'FORBIDDEN', reason: 'SOMETHING', message: 'no' } },
        { status: 403 },
      ),
    );
    const faucet = new DegenFaucet({ baseUrl: 'https://f.example/api', fetch: f.fetch });
    const err = (await faucet.me().catch((e) => e)) as FaucetError;
    expect(err.reason).toBeNull();
    expect(err.retryAt).toBeNull();
  });

  it('waitForClaim reports each new status once and stops at a final one', async () => {
    const seq = [
      claim(),
      claim(),
      claim({ status: 'sent', txHash: 'AB'.repeat(32) }),
      claim({ status: 'confirmed', txHash: 'AB'.repeat(32), height: 42 }),
    ];
    let i = 0;
    const f = fake(() => Response.json(seq[Math.min(i++, seq.length - 1)]));
    const faucet = new DegenFaucet({ baseUrl: 'https://f.example/api', fetch: f.fetch });
    const seen: string[] = [];
    const done = await faucet.waitForClaim('c1', {
      intervalMs: 1,
      onUpdate: (c) => seen.push(c.status),
    });
    expect(done).toMatchObject({ status: 'confirmed', height: 42 });
    expect(seen).toEqual(['queued', 'sent', 'confirmed']);
    expect(f.calls[0]!.url).toBe('https://f.example/api/claim/c1');
  });

  it('waitForClaim times out with TimeoutError', async () => {
    const f = fake(() => Response.json(claim()));
    const faucet = new DegenFaucet({ baseUrl: 'https://f.example/api', fetch: f.fetch });
    await expect(
      faucet.waitForClaim('c1', { intervalMs: 5, timeoutMs: 20 }),
    ).rejects.toBeInstanceOf(TimeoutError);
  });
});
