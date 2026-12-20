/**
 * In-memory indexer API, chain REST and faucet service for page tests, served through the SDK
 * clients' `fetch` option, plus a connected test signer (no keys: signatures are not checked here,
 * the service tests cover that).
 */
import { QueryClient } from '@tanstack/react-query';
import {
  DegenApi,
  DegenClient,
  DegenFaucet,
  DegenSocket,
  buildSignInMessage,
  getNetwork,
  toBech32,
  type FetchLike,
  type Signer,
} from '@degen/sdk';
import type {
  FaucetClaim,
  FaucetEligibility,
  FaucetStatus,
  NetworkStatus,
  Session,
} from '@degen/types';

export const ME = toBech32(new Uint8Array(20).fill(7));
export const OTHER = toBech32(new Uint8Array(20).fill(8));
export const TX_HASH = 'EF'.repeat(32);

class SilentSocket {
  readyState = 0;
  onopen = null;
  onclose = null;
  onmessage = null;
  onerror = null;
  send() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface FakeState {
  session: Session | null;
  status: FaucetStatus;
  x: FaucetEligibility['x'];
  reasons: FaucetEligibility['reasons'];
  nextClaimAt: number | null;
  /** answer of POST /api/claim when set */
  refuse: { status: number; reason: string; retryAt: number | null } | null;
  claims: Array<{ address: string; turnstileToken: string }>;
  polls: number;
  calls: string[];
}

export function baseStatus(over: Partial<FaucetStatus> = {}): FaucetStatus {
  return {
    enabled: true,
    paused: false,
    dry: false,
    faucetAddress: OTHER,
    balance: '900000000000',
    amount: '1000000000',
    bonusMultiplier: 2,
    queue: 3,
    cooldownHours: 24,
    minXAgeDays: 30,
    requireX: true,
    ipPerDay: 3,
    globalPerHour: 500,
    globalRemaining: 480,
    turnstileSiteKey: null,
    mockX: false,
    ...over,
  };
}

export function createFake(over: Partial<FakeState> = {}) {
  const state: FakeState = {
    session: null,
    status: baseStatus(),
    x: null,
    reasons: [],
    nextClaimAt: null,
    refuse: null,
    claims: [],
    polls: 0,
    calls: [],
    ...over,
  };
  const network: NetworkStatus = {
    chainId: 'degen-local-1',
    height: 120,
    blockTimeMs: 1000,
    tps1m: 0,
    validators: 1,
    bondedPct: '50',
    indexerLagBlocks: 0,
    paused: { bridge: false },
  };
  let claim: FaucetClaim | null = null;

  const me = (): FaucetEligibility => {
    const reasons = [...state.reasons];
    if (!state.session) reasons.unshift('NO_SESSION');
    else if (state.status.requireX && !state.x) reasons.unshift('X_NOT_LINKED');
    else if (state.x && !state.x.ageOk) reasons.unshift('X_TOO_NEW');
    return {
      address: state.session?.address ?? null,
      x: state.session ? state.x : null,
      amount: '2000000000',
      bonus: true,
      nextClaimAt: state.nextClaimAt,
      reasons,
      lastClaim: null,
    };
  };

  const fetch: FetchLike = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    state.calls.push(`${method} ${url.pathname}`);
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, string>) : {};
    const p = url.pathname;
    if (p === '/v1/status') return json(200, network);
    if (p === '/v1/auth/me')
      return state.session
        ? json(200, state.session)
        : json(401, { error: { code: 'UNAUTHORIZED' } });
    if (p === '/v1/auth/nonce') {
      const nonce = 'nonce-12345678';
      return json(200, {
        nonce,
        message: buildSignInMessage({
          host: window.location.host,
          address: body['address'] ?? '',
          nonce,
          issued: new Date().toISOString(),
        }),
      });
    }
    if (p === '/v1/auth/verify') {
      state.session = {
        address: body['address'] ?? '',
        name: null,
        x: null,
        expiresAt: Date.now() + 1e9,
      };
      return json(200, state.session);
    }
    if (p.startsWith('/cosmos/bank/v1beta1/balances/'))
      return json(200, { balance: { denom: 'udegen', amount: '5000000' }, balances: [] });
    if (p === '/api/status') return json(200, state.status);
    if (p === '/api/me') return json(200, me());
    if (p === '/api/claim' && method === 'POST') {
      state.claims.push({
        address: body['address'] ?? '',
        turnstileToken: body['turnstileToken'] ?? '',
      });
      if (state.refuse)
        return json(state.refuse.status, {
          error: {
            code: 'RATE_LIMITED',
            reason: state.refuse.reason,
            message: 'no',
            retryAt: state.refuse.retryAt,
          },
        });
      claim = {
        id: 'c1',
        address: body['address'] ?? '',
        amount: '2000000000',
        bonus: true,
        status: 'queued',
        txHash: null,
        height: null,
        error: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      return json(202, claim);
    }
    if (p === '/api/claim/c1' && claim) {
      state.polls += 1;
      claim =
        state.polls === 1
          ? { ...claim, status: 'sent', txHash: TX_HASH }
          : { ...claim, status: 'confirmed', txHash: TX_HASH, height: 130 };
      return json(200, claim);
    }
    return json(404, { error: { code: 'NOT_FOUND', message: 'not found' } });
  };
  return { state, fetch };
}

/** A connected wallet for tests: signs nothing real. */
export function testSigner(address = ME): Signer {
  return {
    kind: 'local',
    getAccount: async () => ({ address, pubKey: 'A'.repeat(44), name: null }),
    signArbitrary: async () => ({ signatureBase64: 'c2ln', pubKey: 'A'.repeat(44) }),
    signAndBroadcast: async () => {
      throw new Error('the faucet app sends no txs');
    },
    disconnect: async () => undefined,
    on: () => () => undefined,
  };
}

export function fakeClients(fetch: FetchLike, signer?: Signer) {
  const network = getNetwork('local');
  return {
    api: new DegenApi({ network, fetch, retries: 0 }),
    client: new DegenClient({ network, fetch }),
    ws: new DegenSocket({ network, WebSocket: SilentSocket as never }),
    queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    faucet: new DegenFaucet({ baseUrl: `${window.location.origin}/api`, fetch, retries: 0 }),
    ...(signer ? { signer } : {}),
  };
}
