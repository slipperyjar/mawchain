/**
 * Who is claiming: the session address (cookie `degen_session`, 02 §6), the linked X account and
 * the on-chain signals for the bonus. X data and `txCount` come from the API's internal endpoint
 * `GET /internal/address/:addr/meta` (02 §12.1); the primary name from the public
 * `GET /v1/names/reverse/:addr`. With FAUCET_MOCK_X (localnet only) every session counts as linked
 * to a year-old X account.
 */
import { DegenApi, request, type FetchLike } from '@degen/sdk';
import {
  readCookie,
  SESSION_COOKIE,
  verifySession,
  isRevoked,
  type Redis,
} from '@degen/service-shared';
import type { FaucetEnv } from './env.ts';

export interface XAccount {
  id: string;
  handle: string;
  createdAt: number | null;
}

export interface AddressSignals {
  x: XAccount | null;
  /** Txs the address signed itself (indexer `address_meta.tx_count`). */
  txCount: number;
  hasPrimaryName: boolean;
}

export interface Identity {
  /** Session address from the cookie, null when signed out or revoked. */
  session(cookieHeader: string | undefined): Promise<string | null>;
  signals(address: string): Promise<AddressSignals>;
}

interface MetaResponse {
  txCount: number;
  xLinked: boolean;
  x: { id?: string; handle: string; createdAt: number | null; followers: number | null } | null;
}

const YEAR = 365 * 86_400_000;

export function mockX(address: string, now = Date.now()): XAccount {
  return { id: `mock:${address}`, handle: `mock_${address.slice(-6)}`, createdAt: now - YEAR };
}

export function createIdentity(
  env: Pick<FaucetEnv, 'sessionSecret' | 'apiUrl' | 'internalToken' | 'mockX' | 'requireX'>,
  deps: { redis: Redis | null; fetch?: FetchLike; log?: { warn: (o: object, m: string) => void } },
): Identity {
  const api = new DegenApi({
    baseUrl: `${env.apiUrl}/v1`,
    fetch: deps.fetch,
    retries: 1,
    timeoutMs: 5000,
  });
  const http = { fetch: deps.fetch, timeoutMs: 5000, retries: 1 };

  async function meta(address: string): Promise<MetaResponse | null> {
    if (!env.internalToken) return null;
    const res = await request(
      env.apiUrl,
      `/v1/internal/address/${encodeURIComponent(address)}/meta`,
      {},
      { ...http, headers: { authorization: `Bearer ${env.internalToken}` } },
    );
    if (res.status !== 200)
      throw new Error(
        `internal meta answered HTTP ${res.status} (check INTERNAL_TOKEN and INTERNAL_ALLOWED_IPS)`,
      );
    return res.body as MetaResponse;
  }

  return {
    async session(cookieHeader) {
      if (!env.sessionSecret) return null;
      const value = readCookie(cookieHeader, SESSION_COOKIE);
      if (!value) return null;
      const claims = verifySession(value, env.sessionSecret);
      if (!claims) return null;
      if (deps.redis && (await isRevoked(deps.redis, claims.sig))) return null;
      return claims.addr;
    },

    async signals(address) {
      const [m, name] = await Promise.all([
        meta(address),
        api.reverseName(address).catch((e: unknown) => {
          deps.log?.warn({ err: String(e) }, 'primary name lookup failed: no bonus from a name');
          return null;
        }),
      ]);
      let x: XAccount | null = null;
      if (env.mockX) x = mockX(address);
      else if (m?.x && m.x.id) x = { id: m.x.id, handle: m.x.handle, createdAt: m.x.createdAt };
      // Same rule as the name resolver: a live, unexpired record that points back at the address.
      const hasPrimaryName =
        !!name && !name.inGrace && name.expiresAt > Date.now() && name.primaryFor === address;
      return { x, txCount: m?.txCount ?? 0, hasPrimaryName };
    },
  };
}
