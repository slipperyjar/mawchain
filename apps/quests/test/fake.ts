/**
 * In-memory indexer API (status, sign-in), chain REST and quests functions for UI tests, served
 * through the SDK clients' `fetch` option, plus a connected test signer (no keys: signatures are not
 * checked here; the functions tests cover sessions).
 */
import { QueryClient } from '@tanstack/react-query';
import {
  DegenApi,
  DegenClient,
  DegenQuests,
  DegenSocket,
  buildSignInMessage,
  getNetwork,
  toBech32,
  type FetchLike,
  type Signer,
} from '@degen/sdk';
import type {
  BadgeView,
  NetworkStatus,
  QuestView,
  QuestsMe,
  QuestsState,
  Referrals,
  Session,
} from '@degen/types';

export const ME = toBech32(new Uint8Array(20).fill(7));
export const OTHER = toBech32(new Uint8Array(20).fill(8));
export const TX_HASH = 'AB'.repeat(32);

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

export function quest(over: Partial<QuestView> & { id: string }): QuestView {
  return {
    group: 'Pump',
    kind: 'launch_token',
    title: over.id,
    description: 'Do the thing.',
    app: 'pump',
    action: 'http://localhost:3003/create?ref=quests',
    reward: 200,
    verification: 'onchain',
    repeatable: false,
    minWaitSec: 0,
    state: 'todo',
    count: 0,
    readyAt: null,
    progress: null,
    target: null,
    ...over,
  };
}

export function meOf(over: Partial<QuestsMe> = {}): QuestsMe {
  return {
    address: ME,
    xHandle: 'trencher',
    refCode: 'abc12345',
    refLink: 'http://localhost:3010/?ref=abc12345',
    referrer: null,
    points: 50,
    rank: 3,
    streak: 0,
    checkedInToday: false,
    held: false,
    ...over,
  };
}

export interface FakeState {
  session: Session | null;
  /** the server has a profile for the session address */
  joined: boolean;
  me: QuestsMe;
  quests: QuestView[];
  /** answers of POST /api/quests/:id/verify, consumed in order */
  verify: Record<string, Array<{ status: number; body: unknown }>>;
  badges: BadgeView[];
  calls: string[];
  bodies: Record<string, unknown>;
}

export function createFake(over: Partial<FakeState> = {}) {
  const now = Date.now();
  const state: FakeState = {
    session: null,
    joined: false,
    me: meOf(),
    quests: [
      quest({
        id: 's1-link-x',
        group: 'Onboarding',
        title: 'Link X',
        verification: 'meta',
        kind: 'x_linked',
        action: null,
        reward: 50,
      }),
      quest({
        id: 's1-daily',
        group: 'Daily',
        title: 'Daily check-in',
        verification: 'daily',
        kind: 'daily',
        action: null,
        reward: 20,
        repeatable: true,
      }),
      quest({ id: 's1-deploy-coin', title: 'Deploy a coin' }),
      quest({
        id: 's1-curve-buys',
        title: 'Buy on 5 different curves',
        kind: 'curve_buy_count',
        reward: 250,
      }),
      quest({
        id: 's1-follow-x',
        group: 'Social',
        title: 'Follow on X',
        verification: 'timer',
        kind: 'social',
        action: 'https://x.com/intent/follow?screen_name=degen',
        reward: 25,
        minWaitSec: 20,
      }),
    ],
    verify: {},
    badges: [],
    calls: [],
    bodies: {},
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

  const view = (): QuestsState => ({
    season: {
      id: 's1',
      name: 'Season 1',
      startsAt: now - 86_400_000,
      endsAt: now + 10 * 86_400_000,
      active: true,
    },
    quests: state.quests,
    address: state.session?.address ?? null,
    me: state.session && state.joined ? state.me : null,
    now: Date.now(),
  });

  const fetch: FetchLike = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const p = url.pathname;
    state.calls.push(`${method} ${p}`);
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (method === 'POST') state.bodies[p] = body;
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
          address: String(body['address'] ?? ''),
          nonce,
          issued: new Date().toISOString(),
        }),
      });
    }
    if (p === '/v1/auth/verify') {
      state.session = {
        address: String(body['address'] ?? ''),
        name: null,
        x: null,
        expiresAt: Date.now() + 1e9,
      };
      return json(200, state.session);
    }
    if (p.startsWith('/cosmos/bank/v1beta1/balances/'))
      return json(200, { balance: { denom: 'udegen', amount: '5000000' }, balances: [] });

    if (p === '/api/state') return json(200, view());
    if (p === '/api/profile' && method === 'POST') {
      state.joined = true;
      return json(200, state.me);
    }
    const v = /^\/api\/quests\/([^/]+)\/verify$/.exec(p);
    if (v && method === 'POST') {
      const next = state.verify[v[1] as string]?.shift();
      if (!next) return json(500, { error: { code: 'INTERNAL', message: 'no answer queued' } });
      const b = next.body as { quest?: QuestView; me?: QuestsMe };
      if (b.quest) state.quests = state.quests.map((q) => (q.id === b.quest!.id ? b.quest! : q));
      if (b.me) state.me = b.me;
      return json(next.status, next.body);
    }
    const o = /^\/api\/quests\/([^/]+)\/open$/.exec(p);
    if (o && method === 'POST') {
      const q = state.quests.find((x) => x.id === o[1]) as QuestView;
      const opened = { ...q, state: 'open' as const, readyAt: Date.now() + q.minWaitSec * 1000 };
      state.quests = state.quests.map((x) => (x.id === q.id ? opened : x));
      return json(200, opened);
    }
    if (p === '/api/daily' && method === 'POST') {
      state.me = {
        ...state.me,
        streak: state.me.streak + 1,
        checkedInToday: true,
        points: state.me.points + 20,
      };
      return json(200, {
        outcome: 'credited',
        credited: 20,
        streak: state.me.streak,
        me: state.me,
      });
    }
    if (p === '/api/referrals') {
      const r: Referrals = {
        code: state.me.refCode,
        link: state.me.refLink,
        required: 5,
        reward: 300,
        minXAgeDays: 30,
        minFollowers: 10,
        invitees: [],
      };
      return json(200, r);
    }
    if (p === '/api/badges') return json(200, state.badges);
    const c = /^\/api\/badges\/([^/]+)\/claim$/.exec(p);
    if (c && method === 'POST') {
      state.badges = state.badges.map((b) =>
        b.id === c[1] ? { ...b, claim: { status: 'minted', txHash: TX_HASH, error: null } } : b,
      );
      return json(
        200,
        state.badges.find((b) => b.id === c[1]),
      );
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
      throw new Error('the quests app sends no txs');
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
    quests: new DegenQuests({ baseUrl: `${window.location.origin}/api`, fetch, retries: 0 }),
    ...(signer ? { signer } : {}),
  };
}
