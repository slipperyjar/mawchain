import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Address, TokenAddress } from '@degen/types';
import { DegenApi } from '../src/api.ts';
import { signIn } from '../src/auth.ts';
import { ApiError } from '../src/errors.ts';
import { NameService, parseRecipient } from '../src/names.ts';
import { LocalSigner } from '../src/wallet/local.ts';
import { startMockServer, type MockServer } from './mock-server.ts';

// TEST ONLY public mnemonic (chain/scripts/genesis/test-mnemonics.env).
const ALICE =
  'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash';

/** fetch with a cookie jar, like a browser with credentials: 'include'. */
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

let mock: MockServer;
let api: DegenApi;
let ta: TokenAddress;
let gradTa: TokenAddress;
let trader: Address;

beforeAll(async () => {
  mock = await startMockServer({ tickMs: 0, seed: 7 });
  api = new DegenApi({ baseUrl: mock.url, retries: 2 });
  const curveToken = [...mock.chain.tokens.values()].find(
    (t) => !t.complete && t.trades.length > 3,
  );
  const graduated = [...mock.chain.tokens.values()].find((t) => t.complete);
  ta = curveToken!.token.ta as TokenAddress;
  gradTa = graduated!.token.ta as TokenAddress;
  trader = curveToken!.trades[0]!.trader;
});
afterAll(async () => {
  await mock.close();
});

describe('DegenApi against the mock server (02 §3)', () => {
  it('status, search, tokens with cursor pagination', async () => {
    const s = await api.status();
    expect(s.chainId).toBe('degen-local-1');
    const p1 = await api.tokens({ sort: 'new', limit: 10 });
    expect(p1.items).toHaveLength(10);
    expect(p1.next).not.toBeNull();
    const p2 = await api.tokens({ sort: 'new', limit: 10, cursor: p1.next });
    expect(p2.items[0]?.ta).not.toBe(p1.items[0]?.ta);
    expect(p1.items[0]!.createdAt).toBeGreaterThanOrEqual(p1.items[1]!.createdAt);
    const found = await api.search(p1.items[0]!.symbol);
    expect(found.some((r) => r.kind === 'token' && r.id === p1.items[0]!.ta)).toBe(true);
    const curveOnly = await api.tokens({ status: 'curve', limit: 200 });
    expect(curveOnly.items.every((t) => t.status === 'curve')).toBe(true);
  });

  it('token detail, trades, candles, holders, top traders, pools, profile', async () => {
    const t = await api.token(ta);
    expect(t.ta).toBe(ta);
    expect(t.stats.curve?.progressBps).toBeGreaterThanOrEqual(0);
    expect(t.stats.priceQuote).toMatch(/^\d+(\.\d+)?$/);
    const trades = await api.trades(ta, { limit: 5 });
    expect(trades.items.length).toBeGreaterThan(0);
    expect(trades.items[0]!.ts).toBeGreaterThanOrEqual(trades.items.at(-1)!.ts);
    expect(
      trades.items.every((x) => /^\d+$/.test(x.tokenAmount) && /^\d+$/.test(x.quoteAmount)),
    ).toBe(true);
    const buys = await api.trades(ta, { side: 'buy', limit: 200 });
    expect(buys.items.every((x) => x.side === 'buy')).toBe(true);
    const candles = await api.candles(ta, { tf: '1h' });
    expect(candles.length).toBeGreaterThan(0);
    expect(candles.reduce((n, c) => n + c.n, 0)).toBe(mock.chain.tokens.get(ta)!.trades.length);
    const holders = await api.holders(ta, 5);
    expect(holders[0]!.tags).toContain('curve');
    const top = await api.topTraders(ta, 3);
    expect(top.length).toBeLessThanOrEqual(3);
    expect(await api.tokenPools(ta)).toEqual([]);
    const pools = await api.tokenPools(gradTa);
    expect(pools[0]?.source).toBe('graduation');
    expect(await api.pool(pools[0]!.id)).toMatchObject({ id: pools[0]!.id });
    expect(Array.isArray(await api.poolCandles(pools[0]!.id, '1h'))).toBe(true);
    await api.tokenProfile(ta);
  });

  it('pulse, trending, pools list', async () => {
    const migrated = await api.pulse('migrated');
    expect(migrated.every((t) => t.status === 'graduated')).toBe(true);
    const trending = await api.trending('h24', 5);
    expect(trending.length).toBeLessThanOrEqual(5);
    const pools = await api.pools({ sort: 'tvl' });
    expect(pools.items.length).toBeGreaterThan(0);
  });

  it('wallets: portfolio, activity, trades, created, nfts', async () => {
    const pf = await api.portfolio(trader);
    expect(pf.address).toBe(trader);
    expect(pf.positions.length).toBeGreaterThan(0);
    const act = await api.activity(trader, { limit: 5 });
    expect(act.items.length).toBeGreaterThan(0);
    const wt = await api.walletTrades(trader, { ta });
    expect(wt.items.every((x) => x.trader === trader && x.ta === ta)).toBe(true);
    const creator = mock.chain.tokens.get(ta)!.token.creator!;
    expect((await api.created(creator)).some((t) => t.ta === ta)).toBe(true);
    await api.walletNfts(trader);
  });

  it('nft collections, items with filters, traits, activity, offers, drops', async () => {
    const cols = await api.nftCollections();
    expect(cols.items).toHaveLength(3);
    const addr = cols.items.find((c) => c.minted > 0)!.address;
    const listed = await api.nftItems(addr, { listed: true, sort: 'price_asc' });
    const prices = listed.items.map((i) => BigInt(i.listing!.price));
    expect(prices).toEqual([...prices].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    const traits = await api.nftTraits(addr);
    expect(traits.length).toBe(3);
    const t0 = traits[0]!;
    const filtered = await api.nftItems(addr, {
      traits: { [t0.trait_type]: [t0.values[0]!.value] },
    });
    expect(
      filtered.items.every((i) =>
        i.attributes.some((a) => a.trait_type === t0.trait_type && a.value === t0.values[0]!.value),
      ),
    ).toBe(true);
    const item = await api.nftItem(addr, '1');
    expect(item.collection).toBe(addr);
    await api.nftActivity(addr);
    await api.nftOffers(addr);
    expect(
      (await api.nftDrops('live')).length +
        (await api.nftDrops('upcoming')).length +
        (await api.nftDrops('ended')).length,
    ).toBe(3);
  });

  it('names: lookups, 404 → null, and a resolver that skips names in grace', async () => {
    expect((await api.name('anon'))?.name).toBe('anon');
    expect(await api.name('nobody-here')).toBeNull();
    const owner = (await api.name('anon'))!.owner;
    expect((await api.reverseName(owner))?.name).toBe('anon');
    expect((await api.namesByOwner(owner)).length).toBeGreaterThan(0);
    const names = new NameService(api.nameResolver());
    expect(await names.resolve('anon.degen')).toBe(owner);
    expect(await names.resolve('grunt')).toBeNull(); // expired, in grace
    expect(await names.reverse(owner)).toBe('anon');
    expect(await parseRecipient('anon.degen', names)).toMatchObject({
      address: owner,
      name: 'anon',
    });
  });

  it('explorer: blocks, txs, validators', async () => {
    const blocks = await api.blocks({ limit: 2 });
    expect(blocks.items.length).toBeGreaterThan(0);
    const b = await api.block(blocks.items[0]!.height);
    expect(b.height).toBe(blocks.items[0]!.height);
    const txs = await api.txs({ address: trader, limit: 3 });
    expect(txs.items.every((t) => t.signer === trader)).toBe(true);
    const tx = await api.tx(txs.items[0]!.hash);
    expect(tx?.hash).toBe(txs.items[0]!.hash);
    expect(await api.tx('F'.repeat(64))).toBeNull();
    expect((await api.validators()).length).toBe(3);
  });

  it('errors: 400 / 404 as ApiError with the 02 §1.5 code', async () => {
    const e = await api.tokens({ limit: 500 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
    await expect(api.token('maw1notatoken' as TokenAddress)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    await expect(api.watchlist()).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
  });

  it('retries idempotent requests on 5xx and 429, but not forever', async () => {
    mock.failNext('/status', 503, 2);
    await expect(api.status()).resolves.toMatchObject({ chainId: 'degen-local-1' });
    mock.failNext('/status', 429, 1);
    await expect(api.status()).resolves.toBeTruthy();
    mock.failNext('/status', 500, 3);
    await expect(api.status()).rejects.toMatchObject({ status: 500, code: 'INTERNAL' });
  });

  it('ADR-036 sign-in, session cookie, authed endpoints, logout', async () => {
    const authed = new DegenApi({ baseUrl: mock.url, fetch: cookieFetch() });
    const key = LocalSigner.fromMnemonic(ALICE);
    const signer = {
      getAccount: async () => ({
        address: key.address,
        pubKey: Buffer.from(key.pubkey).toString('base64'),
      }),
      signArbitrary: (data: string) => key.signArbitrary(data),
    };
    const host = new URL(mock.url).host;
    expect(await authed.authMe()).toBeNull();
    const session = await signIn(signer, authed, { host });
    expect(session.address).toBe(key.address);
    expect((await authed.authMe())?.address).toBe(key.address);

    expect(await authed.putWatchlist([ta, ta, gradTa])).toEqual([ta, gradTa]);
    expect(await authed.watchlist()).toEqual([ta, gradTa]);
    const settings = await authed.terminalSettings();
    expect(await authed.putTerminalSettings({ ...settings, slippageBps: 300 })).toMatchObject({
      slippageBps: 300,
    });
    expect(
      await authed.putTrackedWallets([{ address: trader, label: 'whale\u202e', color: '#ff0000' }]),
    ).toEqual([{ address: trader, label: 'whale', color: '#ff0000' }]);
    const c = await authed.postComment({ ta, body: '  gm\u200b trenches  ' });
    expect(c.body).toBe('gm trenches');
    expect((await authed.likeComment(c.id)).likedByMe).toBe(true);
    await authed.deleteComment(c.id);
    const prof = await authed.putProfile({ displayName: 'Alice', bio: null, avatar: null });
    expect(prof.displayName).toBe('Alice');
    expect(await authed.report({ kind: 'token', id: ta, reason: 'spam' })).toEqual({ ok: true });

    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2,
      0, 0, 0, 1, 0, 8, 6, 0, 0, 0,
    ]);
    const up = await authed.uploadMedia(new Blob([png], { type: 'image/png' }), 'a.png');
    expect(up).toMatchObject({ width: 512, height: 256 });
    expect(up.url).toBe(`https://media.mawchain.com/${up.sha256}.webp`);
    await expect(
      authed.uploadMedia(new Blob([new Uint8Array([1, 2, 3])]), 'x.bin'),
    ).rejects.toMatchObject({ status: 400 });

    await authed.authLogout();
    expect(await authed.authMe()).toBeNull();
  });

  it('sign-in refuses a reused nonce and a foreign signature', async () => {
    const key = LocalSigner.fromMnemonic(ALICE);
    const other = LocalSigner.fromMnemonic(ALICE, { index: 1 });
    const { nonce, message } = await api.authNonce(key.address);
    const bad = await other.signArbitrary(message);
    await expect(api.authVerify({ address: key.address, nonce, ...bad })).rejects.toMatchObject({
      status: 401,
    });
    const good = await key.signArbitrary(message);
    await expect(api.authVerify({ address: key.address, nonce, ...good })).rejects.toMatchObject({
      status: 401,
    }); // nonce burnt
  });
});

describe('answers that are not JSON', () => {
  it('a 2xx HTML page is an error, not a value', async () => {
    const fake = (async () =>
      new Response('<!doctype html><title>x</title>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;
    const client = new DegenApi({ baseUrl: 'http://api.test/v1', fetch: fake, retries: 0 });
    const err = await client.call('/status').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 502, code: 'BAD_RESPONSE' });
  });
});

describe('screener endpoints (P12)', () => {
  it('passes window and order to /tokens and reads /boosts and /stats/market', async () => {
    const urls: string[] = [];
    const fake = (async (input: string | URL | Request) => {
      urls.push(String(input));
      const path = new URL(String(input)).pathname;
      const body = path.endsWith('/tokens')
        ? { items: [], next: null }
        : path.endsWith('/boosts')
          ? []
          : {
              volumeQuote: '12.5',
              trades: 3,
              buys: 2,
              sells: 1,
              traders: 2,
              newTokens: 1,
              graduated: 0,
              updatedAt: 1,
            };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const client = new DegenApi({ baseUrl: 'http://api.test/v1', fetch: fake });
    await client.tokens({ sort: 'trending', window: 'm5', order: 'asc', limit: 200 });
    await client.tokens({ sort: 'change6h' });
    expect(await client.boosts(5)).toEqual([]);
    expect((await client.marketStats()).volumeQuote).toBe('12.5');
    expect(urls).toEqual([
      'http://api.test/v1/tokens?sort=trending&window=m5&order=asc&limit=200',
      'http://api.test/v1/tokens?sort=change6h',
      'http://api.test/v1/boosts?limit=5',
      'http://api.test/v1/stats/market',
    ]);
  });

  it('sends kind=banner with a banner upload and nothing extra for images', async () => {
    const forms: FormData[] = [];
    const fake = (async (_input: string | URL | Request, init?: RequestInit) => {
      forms.push(init?.body as FormData);
      return new Response(JSON.stringify({ sha256: 'ab', url: 'u', width: 1500, height: 500 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const client = new DegenApi({ baseUrl: 'http://api.test/v1', fetch: fake });
    await client.uploadMedia(new Blob([new Uint8Array([1])]), 'b.png', 'banner');
    await client.uploadMedia(new Blob([new Uint8Array([1])]), 'a.png');
    expect(forms[0]?.get('kind')).toBe('banner');
    expect(forms[0]?.get('file')).toBeInstanceOf(Blob);
    expect(forms[1]?.has('kind')).toBe(false);
  });

  it('P15 NFT routes: query parameters, 404 allowlist → null, publish and banner bodies', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      const path = new URL(url).pathname;
      if (path.includes('/nft/allowlists/'))
        return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'x' } }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      const body =
        path.endsWith('/collections') || path.endsWith('/nfts') || path.endsWith('activity')
          ? { items: [], next: null }
          : [];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const client = new DegenApi({ baseUrl: 'http://api.test/v1', fetch: fake });
    const c = 'maw1coll';
    await client.nftCollections({
      sort: 'trending',
      window: 'd7',
      creator: 'maw1me',
      verified: true,
    });
    await client.nftHolders(c, 50);
    await client.nftHistory(c, '1d');
    expect(await client.nftAllowlist('AB'.repeat(32))).toBeNull();
    await client.walletNfts('maw1me', { listed: true });
    await client.walletNftOffers('maw1me', 'received');
    await client.publishCollection({ items: [{ name: 'A', image: 'u' }] });
    await client.putCollectionProfile(c, { banner: null });
    await client.nftActivity(c, { nftId: '7', kind: 'sale' });
    await client.walletNftActivity('maw1me', { cursor: 'abc', limit: 10 });
    expect(calls.map((x) => `${x.method} ${x.url}`)).toEqual([
      'GET http://api.test/v1/nft/collections?sort=trending&window=d7&creator=maw1me&verified=1',
      'GET http://api.test/v1/nft/collections/maw1coll/holders?limit=50',
      'GET http://api.test/v1/nft/collections/maw1coll/history?tf=1d',
      `GET http://api.test/v1/nft/allowlists/${'ab'.repeat(32)}`,
      'GET http://api.test/v1/wallets/maw1me/nfts?listed=1',
      'GET http://api.test/v1/wallets/maw1me/nft-offers?side=received',
      'POST http://api.test/v1/media/collection',
      'PUT http://api.test/v1/nft/collections/maw1coll/profile',
      'GET http://api.test/v1/nft/collections/maw1coll/activity?kind=sale&nft=7',
      'GET http://api.test/v1/wallets/maw1me/nft-activity?cursor=abc&limit=10',
    ]);
    expect(calls[6]?.body).toEqual({ items: [{ name: 'A', image: 'u' }] });
    expect(calls[7]?.body).toEqual({ banner: null });
  });
});
