/**
 * Live e2e (P09 §4): localnet + indexer + API + this service with `FAUCET_MOCK_X=1` (SETUP §7).
 * Run: `DEGEN_E2E=1 pnpm --filter @degen/service-faucet test:e2e`.
 *
 * A fresh key each run (no on-chain account needed to sign in) → ADR-036 session from the real API
 * → simulated X → claim → the claim is confirmed and the balance grew by exactly the payout → a
 * second claim is refused with COOLDOWN. The browser is played by a fetch that keeps the session
 * cookie and sends the faucet app's Origin, like the app behind its proxy.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { appUrl, DENOM } from '@degen/config';
import { DegenApi } from '@degen/sdk/api';
import type { FetchLike } from '@degen/sdk/core';
import { signIn } from '@degen/sdk/auth';
import { DegenClient } from '@degen/sdk/client';
import { DegenFaucet, FaucetError } from '@degen/sdk/faucet';
import { LocalSigner } from '@degen/sdk/wallet';

const FAUCET_URL = process.env.FAUCET_URL ?? 'http://localhost:8090';
const API_URL = process.env.API_URL ?? 'http://localhost:8080';
const ORIGIN = appUrl('faucet', 'local').replace(/\/+$/, '');

/** A tiny cookie jar: keeps `degen_session` from the API and sends it with the app's Origin. */
function browserFetch(): FetchLike {
  let session: string | null = null;
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('origin', ORIGIN);
    if (session) headers.set('cookie', `degen_session=${session}`);
    const res = await fetch(input, { ...init, headers });
    for (const c of res.headers.getSetCookie()) {
      const m = /^degen_session=([^;]*)/.exec(c);
      if (m) session = m[1] || null;
    }
    return res;
  };
}

describe.runIf(process.env.DEGEN_E2E === '1')('faucet on localnet', () => {
  it('pays a signed-in address once, then holds it to the cooldown', async () => {
    const http = browserFetch();
    const api = new DegenApi({ baseUrl: `${API_URL}/v1`, fetch: http, retries: 0 });
    const faucet = new DegenFaucet({ baseUrl: `${FAUCET_URL}/api`, fetch: http, retries: 0 });
    const client = new DegenClient({ network: 'local' });

    const status = await faucet.status();
    expect(status.mockX, 'start the service with FAUCET_MOCK_X=1').toBe(true);
    expect(status.enabled, 'faucet is off: check its balance and env').toBe(true);

    const key = LocalSigner.fromPrivateKey(new Uint8Array(randomBytes(32)));
    const pubKey = Buffer.from(key.pubkey).toString('base64');
    const session = await signIn(
      {
        getAccount: async () => ({ address: key.address, pubKey }),
        signArbitrary: (d) => key.signArbitrary(d),
      },
      api,
      { host: new URL(ORIGIN).host },
    );
    expect(session.address).toBe(key.address);

    const me = await faucet.me();
    expect(me.address).toBe(key.address);
    expect(me.x?.ageOk).toBe(true);
    expect(me.reasons, 'raise FAUCET_IP_PER_DAY for repeated runs').toEqual([]);

    const before = BigInt(await client.getBalance(key.address, DENOM.base));
    const claim = await faucet.claim({ address: key.address, turnstileToken: '' });
    expect(claim.status).toBe('queued');
    expect(claim.amount).toBe(me.amount);

    const seen: string[] = [];
    const done = await faucet.waitForClaim(claim.id, {
      timeoutMs: 60_000,
      intervalMs: 500,
      onUpdate: (c) => seen.push(c.status),
    });
    expect(done.status, done.error ?? '').toBe('confirmed');
    expect(done.txHash).toMatch(/^[0-9A-F]{64}$/);
    expect(seen.at(-1)).toBe('confirmed');

    const after = BigInt(await client.getBalance(key.address, DENOM.base));
    expect(after - before).toBe(BigInt(done.amount));

    const tx = await client.getTx(done.txHash ?? '');
    expect(tx?.code).toBe(0);

    const again = await faucet.claim({ address: key.address, turnstileToken: '' }).catch((e) => e);
    expect(again).toBeInstanceOf(FaucetError);
    expect((again as FaucetError).reason).toBe('COOLDOWN');
    expect((await faucet.me()).nextClaimAt).toBeGreaterThan(Date.now());
  }, 120_000);
});
