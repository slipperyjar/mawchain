import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient } from '@tanstack/react-query';
import {
  DegenApi,
  DegenClient,
  DegenSocket,
  LocalSigner,
  Router,
  type RouterSource,
  type Signer,
  type TxResult,
  type WebSocketCtor,
} from '@degen/sdk';
import { startMockServer, type MockServer } from '@degen/sdk/mock-server';
import type { Candle, Trade } from '@degen/types';
import { WebSocket as NodeWebSocket } from 'ws';
import {
  DegenProvider,
  useActivity,
  useCandles,
  useHolders,
  useName,
  useNetworkStatus,
  useNftCollection,
  useNftItems,
  usePool,
  usePools,
  usePortfolio,
  usePulse,
  useQuote,
  useResolve,
  useSendTx,
  useSession,
  useTokenStats,
  useTopTraders,
  useTrades,
  useTrending,
  useWallet,
  useBalance,
} from '../src/index.ts';

// TEST ONLY public mnemonic (chain/scripts/genesis/test-mnemonics.env).
const ALICE =
  'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash';

let mock: MockServer;
let api: DegenApi;
let ws: DegenSocket;
let client: DegenClient;

/** fetch with a cookie jar (the API session cookie), like a browser with credentials: 'include'. */
function cookieFetch(): typeof fetch {
  let cookie = '';
  return async (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set('cookie', cookie);
    const res = await fetch(input, { ...init, headers });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]?.endsWith('=') ? '' : (set.split(';')[0] ?? '');
    return res;
  };
}

/** Chain REST stub: balances only (the hooks under test read nothing else from the chain). */
const chainFetch: typeof fetch = async (input) => {
  const url = new URL(String(input));
  if (url.pathname.includes('/by_denom'))
    return Response.json({ balance: { denom: url.searchParams.get('denom'), amount: '4200000' } });
  if (url.pathname.startsWith('/cosmos/bank/v1beta1/balances/'))
    return Response.json({
      balances: [{ denom: 'udegen', amount: '4200000' }],
      pagination: { next_key: null },
    });
  return Response.json({ code: 5, message: 'not found' }, { status: 404 });
};

function wrapper(extra: { signer?: Signer; router?: Router; api?: DegenApi } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <DegenProvider
      network="local"
      appId="trade"
      api={extra.api ?? api}
      ws={ws}
      client={client}
      router={extra.router}
      queryClient={queryClient}
      signer={extra.signer}
    >
      {children}
    </DegenProvider>
  );
}

const firstCurveToken = () =>
  [...mock.chain.tokens.values()].find((t) => !t.complete && t.trades.length > 2)!;

beforeAll(async () => {
  mock = await startMockServer({ tickMs: 0, seed: 11 });
  api = new DegenApi({ baseUrl: mock.url });
  // jsdom replaces the global Event, which breaks Node's built-in WebSocket: use the `ws` package.
  ws = new DegenSocket({ url: mock.wsUrl, WebSocket: NodeWebSocket as unknown as WebSocketCtor });
  client = new DegenClient({ network: 'local', fetch: chainFetch });
});
afterAll(async () => {
  ws.close();
  await mock.close();
});

describe('@degen/react hooks against the mock API/WS', () => {
  it('useNetworkStatus: REST, then live over WS status', async () => {
    const { result } = renderHook(() => useNetworkStatus(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.status).not.toBeNull());
    const h = result.current.status!.height;
    await waitFor(() =>
      expect(mock.connections().some((c) => c.subs.includes('status'))).toBe(true),
    );
    act(() => void mock.tick());
    await waitFor(() => expect(result.current.status!.height).toBe(h + 1));
  });

  it('useTokenStats + useTrades: live trades prepended once (dedupe by id), stats replaced', async () => {
    const mt = firstCurveToken();
    const ta = mt.token.ta!;
    const { result } = renderHook(() => ({ stats: useTokenStats(ta), trades: useTrades(ta) }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.trades.trades.length).toBeGreaterThan(0));
    await waitFor(() => expect(result.current.stats.stats).not.toBeNull());
    const count = result.current.trades.trades.length;
    const live: Trade = { ...mt.trades[0]!, id: '999999:0:0', ts: Date.now() };
    await waitFor(() =>
      expect(mock.connections().some((c) => c.subs.includes(`trades:${ta}`))).toBe(true),
    );
    act(() => {
      mock.publish(`trades:${ta}`, live);
      mock.publish(`trades:${ta}`, live);
    });
    await waitFor(() => expect(result.current.trades.trades[0]?.id).toBe('999999:0:0'));
    expect(result.current.trades.trades).toHaveLength(count + 1);
    act(() => mock.publish(`token:${ta}`, { ...result.current.stats.stats!, holders: 4242 }));
    await waitFor(() => expect(result.current.stats.stats?.holders).toBe(4242));
  });

  it('useTrades applies its filters to live trades too', async () => {
    const mt = firstCurveToken();
    const ta = mt.token.ta!;
    const { result } = renderHook(() => useTrades(ta, { side: 'buy' }), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await waitFor(() =>
      expect(mock.connections().some((c) => c.subs.includes(`trades:${ta}`))).toBe(true),
    );
    act(() => mock.publish(`trades:${ta}`, { ...mt.trades[0]!, id: '888888:0:0', side: 'sell' }));
    act(() => mock.publish(`trades:${ta}`, { ...mt.trades[0]!, id: '888888:1:0', side: 'buy' }));
    await waitFor(() => expect(result.current.trades[0]?.id).toBe('888888:1:0'));
    expect(result.current.trades.some((t) => t.id === '888888:0:0')).toBe(false);
  });

  it('useCandles: updates the last candle in place and appends newer ones', async () => {
    const ta = firstCurveToken().token.ta!;
    const { result } = renderHook(() => useCandles(ta, '1h'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.candles.length).toBeGreaterThan(0));
    const n = result.current.candles.length;
    const last = result.current.candles[n - 1]!;
    await waitFor(() =>
      expect(mock.connections().some((c) => c.subs.includes(`candles:${ta}:1h`))).toBe(true),
    );
    act(() =>
      mock.publish(`candles:${ta}:1h`, { ...last, c: '9.99', n: last.n + 1 } satisfies Candle),
    );
    await waitFor(() => expect(result.current.candles[n - 1]?.c).toBe('9.99'));
    act(() =>
      mock.publish(`candles:${ta}:1h`, { ...last, t: last.t + 3_600_000 } satisfies Candle),
    );
    await waitFor(() => expect(result.current.candles).toHaveLength(n + 1));
  });

  it('usePulse: live upserts and removals', async () => {
    const { result } = renderHook(() => usePulse('new'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await waitFor(() =>
      expect(mock.connections().some((c) => c.subs.includes('pulse:new'))).toBe(true),
    );
    act(() => void mock.launch());
    const launched = mock.chain.order.at(-1)!;
    await waitFor(() => expect(result.current.tokens[0]?.ta).toBe(launched));
    const item = result.current.tokens[0]!;
    act(() => mock.publish('pulse:new', { op: 'remove', item }));
    await waitFor(() => expect(result.current.tokens.some((t) => t.ta === launched)).toBe(false));
  });

  it('lists: trending, holders, top traders, pools, pool, portfolio, activity, NFTs, names', async () => {
    const mt = firstCurveToken();
    const ta = mt.token.ta!;
    const trader = mt.trades[0]!.trader;
    const pool = [...mock.chain.pools.values()][0]!;
    const coll = [...mock.chain.collections.values()][0]!.collection.address;
    const named = mock.chain.names.get('anon')!;
    const { result } = renderHook(
      () => ({
        trending: useTrending('h24', 5),
        holders: useHolders(ta, 10),
        top: useTopTraders(ta, 5),
        pools: usePools('tvl'),
        pool: usePool(pool.id),
        portfolio: usePortfolio(trader),
        activity: useActivity(trader),
        coll: useNftCollection(coll),
        items: useNftItems(coll, { listed: true, sort: 'price_asc' }),
        name: useName(named.owner),
        resolve: useResolve('ANON.degen'),
        expired: useResolve('grunt'),
      }),
      { wrapper: wrapper() },
    );
    await waitFor(() => {
      const r = result.current;
      expect(r.trending.tokens.length).toBeGreaterThan(0);
      expect(r.holders.holders.length).toBeGreaterThan(0);
      expect(r.top.traders.length).toBeGreaterThan(0);
      expect(r.pools.pools.length).toBeGreaterThan(0);
      expect(r.pool.pool?.id).toBe(pool.id);
      expect(r.portfolio.portfolio?.address).toBe(trader);
      expect(r.activity.activity.length).toBeGreaterThan(0);
      expect(r.coll.collection?.address).toBe(coll);
      expect(r.items.items.every((i) => i.listing !== null)).toBe(true);
      expect(r.name.name).toBe('anon');
      expect(r.resolve.address).toBe(named.owner);
      expect(r.expired.isSuccess).toBe(true);
    });
    expect(result.current.expired.address).toBeNull();
    // live activity is prepended once
    const act0 = result.current.activity.activity[0]!;
    await waitFor(() =>
      expect(mock.connections().some((c) => c.subs.includes(`wallet:${trader}`))).toBe(true),
    );
    act(() => mock.publish(`wallet:${trader}`, { ...act0, id: 'live-1' }));
    act(() => mock.publish(`wallet:${trader}`, { ...act0, id: 'live-1' }));
    await waitFor(() => expect(result.current.activity.activity[0]?.id).toBe('live-1'));
    expect(result.current.activity.activity.filter((a) => a.id === 'live-1')).toHaveLength(1);
  });

  it('useWallet: connect a local signer, read name and balance, disconnect', async () => {
    const { result } = renderHook(() => useWallet(), { wrapper: wrapper() });
    expect(result.current.status).toBe('disconnected');
    await act(async () => {
      await result.current.connect('local', { mnemonic: ALICE });
    });
    expect(result.current.status).toBe('connected');
    expect(result.current.address).toBe('maw1cz5y326xrw6d4r4vuyduf47ujvccv92x5ge9ks');
    await waitFor(() => expect(result.current.balance).toBe('4200000'));
    await act(async () => {
      await result.current.disconnect();
    });
    expect(result.current.address).toBeNull();
    await act(async () => {
      await expect(result.current.connect('local', {})).rejects.toThrow();
    });
    expect(result.current.error?.message).toMatch(/privateKey or mnemonic/);
  });

  it('useBalance of another address', async () => {
    const { result } = renderHook(
      () => useBalance('udegen', 'maw1n9anqmzv0pmr2csv3gjwdajcmtsunupmjcvywd'),
      { wrapper: wrapper() },
    );
    await waitFor(() => expect(result.current.balance).toBe('4200000'));
  });

  it('useSendTx: walks signing → broadcasting → pending → success, and reports errors', async () => {
    const seen: string[] = [];
    let fail = false;
    const signer: Signer = {
      kind: 'local',
      getAccount: async () => ({
        address: 'maw1cz5y326xrw6d4r4vuyduf47ujvccv92x5ge9ks',
        pubKey: '',
        name: null,
      }),
      signAndBroadcast: async (_msgs, opts): Promise<TxResult> => {
        opts?.onStatus?.('signing');
        await new Promise((r) => setTimeout(r, 5));
        opts?.onStatus?.('broadcasting', 'AA'.repeat(32));
        await new Promise((r) => setTimeout(r, 5));
        opts?.onStatus?.('pending', 'AA'.repeat(32));
        await new Promise((r) => setTimeout(r, 5));
        if (fail) throw new Error('Price moved');
        return {
          txHash: 'AA'.repeat(32),
          height: 10,
          code: 0,
          rawLog: '',
          gasWanted: 1,
          gasUsed: 1,
          sequence: '1',
        };
      },
      signArbitrary: async () => ({ signatureBase64: '', pubKey: '' }),
      disconnect: async () => undefined,
      on: () => () => undefined,
    };
    const { result } = renderHook(() => useSendTx(), { wrapper: wrapper({ signer }) });
    await waitFor(() => expect(result.current.canSend).toBe(true));
    const statuses = vi.fn((s: string) => seen.push(s));
    await act(async () => {
      await result.current.send([], { onStatus: statuses });
    });
    expect(seen).toEqual(['signing', 'broadcasting', 'pending']);
    expect(result.current.status).toBe('success');
    expect(result.current.txHash).toBe('AA'.repeat(32));
    fail = true;
    await act(async () => {
      await expect(result.current.send([])).rejects.toThrow('Price moved');
    });
    expect(result.current.status).toBe('error');
    act(() => result.current.reset());
    expect(result.current.status).toBe('idle');
  });

  it('useSendTx without a wallet is an error, not a crash', async () => {
    const { result } = renderHook(() => useSendTx(), { wrapper: wrapper() });
    await act(async () => {
      await expect(result.current.send([])).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
    });
    expect(result.current.status).toBe('error');
  });

  it('useSession: ADR-036 sign-in with the connected wallet, then sign-out', async () => {
    const authedApi = new DegenApi({ baseUrl: mock.url, fetch: cookieFetch() });
    const local = LocalSigner.fromMnemonic(ALICE);
    const signer: Signer = {
      kind: 'local',
      getAccount: async () => ({
        address: local.address,
        pubKey: Buffer.from(local.pubkey).toString('base64'),
        name: null,
      }),
      signAndBroadcast: async () => {
        throw new Error('not used');
      },
      signArbitrary: (d) => local.signArbitrary(d),
      disconnect: async () => undefined,
      on: () => () => undefined,
    };
    const host = new URL(mock.url).host;
    const { result } = renderHook(() => useSession({ host }), {
      wrapper: wrapper({ signer, api: authedApi }),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isSignedIn).toBe(false);
    await waitFor(() => expect(result.current.canSignIn).toBe(true));
    await act(async () => {
      await result.current.signIn();
    });
    // TanStack Query notifies observers on the next tick
    await waitFor(() => expect(result.current.session?.address).toBe(local.address));
    expect(result.current.matchesWallet).toBe(true);
    await act(async () => {
      await result.current.signOut();
    });
    await waitFor(() => expect(result.current.isSignedIn).toBe(false));
  });

  it('useQuote: debounces typing (250 ms) and quotes only the last amount', async () => {
    const calls: string[] = [];
    const source: RouterSource = {
      getCurve: async () => null,
      getPoolsByDenom: async (denom) => {
        calls.push(denom);
        const other = 'ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2';
        return denom === 'udegen' || denom === other
          ? [
              {
                id: 1,
                denom0: other,
                denom1: 'udegen',
                reserve0: '1000000000000',
                reserve1: '1000000000000',
                feeBps: 30,
              },
            ]
          : [];
      },
      getParams: async () => ({
        curve: {
          totalSupply: '1',
          initialVirtualToken: '1',
          initialRealToken: '1',
          initialVirtualQuote: '1',
          graduationFee: '0',
          tradeFeeBps: 100,
          protocolShareBps: 7000,
          creatorShareBps: 3000,
        },
        protocolShareBps: 2000,
        maxHops: 3,
      }),
    };
    const router = new Router(source);
    const spy = vi.spyOn(router, 'quote');
    const denomOut = 'ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2';
    const { result, rerender } = renderHook(
      (p: { amount: string }) =>
        useQuote({
          denomIn: 'udegen',
          denomOut,
          amount: p.amount,
          side: 'exactIn',
          slippageBps: 50,
        }),
      {
        wrapper: wrapper({ router }),
        initialProps: { amount: '5000' },
      },
    );
    await waitFor(() => expect(result.current.quote?.amountIn).toBe('5000'));
    for (const a of ['10000', '100000', '1000000']) rerender({ amount: a });
    expect(result.current.isDebouncing).toBe(true);
    expect(result.current.quote?.amountIn).toBe('5000'); // previous quote stays while typing
    await waitFor(() => expect(result.current.quote?.amountIn).toBe('1000000'));
    // the intermediate amounts typed within 250 ms were never quoted
    expect(spy.mock.calls.map(([p]) => String(p.amount))).toEqual(['5000', '1000000']);
    rerender({ amount: '0' });
    expect(result.current.quote).toBeNull();
  });
});
