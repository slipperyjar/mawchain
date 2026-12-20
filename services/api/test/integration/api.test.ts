/**
 * API against the replayed e2e fixture: every 02 §3 endpoint answers 200 with a body that passed
 * its DTO schema (responses are validated before sending, a mismatch is a 500), plus sign-in,
 * CSRF, personal routes, social, moderation, media, internal API and X linking (fake X).
 */
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasIntegrationEnv } from '@degen/service-shared/testing';
import {
  INTERNAL_TOKEN,
  ORIGIN,
  setup,
  signIn,
  teardown,
  testKeys,
  type Ctx,
  type TestKey,
} from './helpers.ts';

describe.skipIf(!hasIntegrationEnv)('API on the e2e fixture', () => {
  let c: Ctx;
  let keys: TestKey[];
  let ids: {
    ta: string;
    ta2: string;
    collection: string;
    nftId: string;
    pool: number;
    name: string;
    owner: string;
    wallet: string;
    hash: string;
  };
  let modCookie: string;
  let userCookie: string;

  beforeAll(async () => {
    c = await setup();
    keys = await testKeys();
    const [t] = await c.sql<
      Array<{ ta: string }>
    >`select ta from tokens where status = 'graduated' limit 1`;
    const [t2] = await c.sql<
      Array<{ ta: string }>
    >`select ta from tokens where status = 'curve' limit 1`;
    const [col] = await c.sql<
      Array<{ address: string }>
    >`select address from nft_collections limit 1`;
    const [item] = await c.sql<
      Array<{ nft_id: string }>
    >`select nft_id from nft_items order by num limit 1`;
    const [n] = await c.sql<
      Array<{ name: string; owner: string }>
    >`select name, owner from names limit 1`;
    const [tr] = await c.sql<
      Array<{ trader: string; tx_hash: string }>
    >`select trader, tx_hash from trades limit 1`;
    ids = {
      ta: t!.ta,
      ta2: t2!.ta,
      collection: col!.address,
      nftId: item!.nft_id,
      pool: 1,
      name: n!.name,
      owner: n!.owner,
      wallet: tr!.trader,
      hash: tr!.tx_hash,
    };
    modCookie = await signIn(c, keys[0]!);
    userCookie = await signIn(c, keys[1]!);
  });
  afterAll(() => teardown(c));

  const get = (url: string, cookie?: string) =>
    c.app.inject({ method: 'GET', url, headers: cookie ? { cookie, origin: ORIGIN } : {} });
  const send = (
    method: 'POST' | 'PUT' | 'DELETE',
    url: string,
    cookie: string | undefined,
    payload?: unknown,
    origin = ORIGIN,
  ) =>
    c.app.inject({
      method,
      url,
      headers: { ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  it('every public GET endpoint of 02 §3 answers 200 with a schema-valid body', async () => {
    const { ta, ta2, collection, nftId, pool, name, owner, wallet, hash } = ids;
    const urls = [
      '/v1/status',
      '/v1/search?q=e2e',
      `/v1/search?q=${ta}`,
      `/v1/search?q=${hash}`,
      '/v1/search?q=1',
      ...[
        'trending',
        'new',
        'mcap',
        'volume24h',
        'change5m',
        'change1h',
        'change6h',
        'change24h',
      ].map((s) => `/v1/tokens?sort=${s}&status=all`),
      ...['m5', 'h1', 'h6', 'h24'].map((w) => `/v1/tokens?sort=trending&window=${w}&order=asc`),
      '/v1/tokens?status=curve',
      '/v1/tokens?status=graduated&limit=1',
      `/v1/tokens/${ta}`,
      `/v1/tokens/${ta}/trades`,
      `/v1/tokens/${ta}/trades?side=buy&minQuote=1&trader=${wallet}`,
      ...['1s', '15s', '1m', '5m', '15m', '1h', '4h', '1d'].map(
        (tf) => `/v1/tokens/${ta}/candles?tf=${tf}`,
      ),
      `/v1/tokens/${ta}/holders`,
      `/v1/tokens/${ta}/top-traders`,
      `/v1/tokens/${ta}/pools`,
      `/v1/tokens/${ta2}/profile`,
      ...['new', 'stretch', 'migrated'].map((col) => `/v1/pulse?col=${col}`),
      '/v1/pulse?col=new&minHolders=1&hasSocials=0&q=a',
      ...['m5', 'h1', 'h6', 'h24'].map((w) => `/v1/trending?window=${w}`),
      '/v1/boosts',
      '/v1/boosts?limit=50',
      '/v1/stats/market',
      ...['tvl', 'volume24h', 'new'].map((s) => `/v1/pools?sort=${s}`),
      `/v1/pools/${pool}`,
      `/v1/pools/${pool}/candles?tf=1m`,
      `/v1/wallets/${wallet}/portfolio`,
      `/v1/wallets/${wallet}/activity`,
      `/v1/wallets/${wallet}/activity?kind=curve_buy`,
      `/v1/wallets/${wallet}/activity?kind=bridge_in,bridge_out`,
      `/v1/wallets/${wallet}/trades`,
      `/v1/wallets/${wallet}/trades?ta=${ta}`,
      `/v1/wallets/${wallet}/created`,
      `/v1/wallets/${wallet}/nfts`,
      `/v1/wallets/${wallet}/meta`,
      ...['volume24h', 'floor', 'new', 'trending'].map((s) => `/v1/nft/collections?sort=${s}`),
      `/v1/nft/collections/${collection}`,
      ...['price_asc', 'price_desc', 'rarity', 'id', 'recent'].map(
        (s) => `/v1/nft/collections/${collection}/items?sort=${s}`,
      ),
      `/v1/nft/collections/${collection}/items?listed=1`,
      `/v1/nft/collections/${collection}/items?traits=${encodeURIComponent('{"Background":["Mud"]}')}`,
      `/v1/nft/collections/${collection}/traits`,
      `/v1/nft/collections/${collection}/activity`,
      `/v1/nft/collections/${collection}/activity?kind=sale`,
      `/v1/nft/collections/${collection}/offers`,
      `/v1/nft/items/${collection}/${nftId}`,
      ...['live', 'upcoming', 'ended'].map((s) => `/v1/nft/drops?state=${s}`),
      `/v1/names/${name}`,
      `/v1/names/reverse/${owner}`,
      `/v1/names/owner/${owner}`,
      '/v1/blocks',
      '/v1/blocks/20',
      `/v1/txs/${hash}`,
      `/v1/txs?address=${wallet}`,
      '/v1/txs',
      '/v1/validators',
      `/v1/comments?ta=${ta}`,
      `/v1/profiles/${wallet}`,
      '/v1/openapi.json',
    ];
    const failures: string[] = [];
    for (const u of urls) {
      const r = await get(u);
      if (r.statusCode !== 200) failures.push(`${u} → ${r.statusCode} ${r.body.slice(0, 200)}`);
    }
    expect(failures).toEqual([]);
  });

  it('pagination: cursors walk a list without repeats', async () => {
    const seen = new Set<string>();
    let url: string | null = '/v1/blocks?limit=7';
    let pages = 0;
    while (url && pages < 10) {
      const r = await get(url);
      const body = r.json() as { items: Array<{ height: number }>; next: string | null };
      for (const b of body.items) {
        expect(seen.has(String(b.height))).toBe(false);
        seen.add(String(b.height));
      }
      url = body.next ? `/v1/blocks?limit=7&cursor=${body.next}` : null;
      pages++;
    }
    expect(seen.size).toBe(c.replay.blocks);
    expect((await get('/v1/blocks?cursor=garbage')).statusCode).toBe(400);
    // keyset cursors on computed sort keys (negated keys included)
    const walk = async (base: string, key: (x: Record<string, unknown>) => string) => {
      const out: string[] = [];
      let next: string | null = null;
      do {
        const r = await get(
          `${base}${base.includes('?') ? '&' : '?'}limit=1${next ? `&cursor=${next}` : ''}`,
        );
        expect(r.statusCode, r.body).toBe(200);
        const body = r.json() as { items: Array<Record<string, unknown>>; next: string | null };
        out.push(...body.items.map(key));
        next = body.next;
      } while (next && out.length < 50);
      return out;
    };
    for (const sort of ['trending', 'new', 'mcap', 'volume24h', 'change1h', 'change24h']) {
      const tas = await walk(`/v1/tokens?sort=${sort}&status=all`, (x) => String(x.ta));
      expect(new Set(tas).size, sort).toBe(2);
    }
    for (const sort of ['volume24h', 'floor', 'new', 'trending'])
      expect(await walk(`/v1/nft/collections?sort=${sort}`, (x) => String(x.address))).toHaveLength(
        1,
      );
    for (const sort of ['price_asc', 'price_desc', 'rarity', 'id', 'recent'])
      expect(
        new Set(
          await walk(`/v1/nft/collections/${ids.collection}/items?sort=${sort}`, (x) =>
            String(x.id),
          ),
        ).size,
        sort,
      ).toBe(2);
  });

  it('errors: 404 with the error body, 400 on bad params, cache-control on public GETs', async () => {
    const nf = await get(`/v1/tokens/${ids.collection.slice(0, -4)}aaaa`);
    expect([400, 404]).toContain(nf.statusCode);
    expect(nf.json()).toMatchObject({
      error: { code: expect.any(String), message: expect.any(String) },
    });
    expect((await get('/v1/tokens?sort=nope')).statusCode).toBe(400);
    expect((await get(`/v1/wallets/${ids.wallet}/activity?kind=bridge_in,nope`)).statusCode).toBe(
      400,
    );
    expect((await get('/v1/nope')).json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect((await get('/v1/status')).headers['cache-control']).toBe('public, max-age=1');
    expect((await get('/v1/validators')).headers['cache-control']).toBe('public, max-age=10');
  });

  it('sign-in: nonce is one-time, wrong signatures fail, logout revokes', async () => {
    const k = keys[2]!;
    const n = await send('POST', '/v1/auth/nonce', undefined, { address: k.address });
    const { nonce, message } = n.json() as { nonce: string; message: string };
    expect(message).toContain(`Domain: localhost:5174`);
    expect(message).toContain(`Address: ${k.address}`);
    const bad = await send('POST', '/v1/auth/verify', undefined, {
      address: k.address,
      pubKey: k.pubKey,
      signatureBase64: Buffer.alloc(64, 1).toString('base64'),
      nonce,
    });
    expect(bad.statusCode).toBe(401);
    // the nonce was consumed by the failed attempt
    const again = await send('POST', '/v1/auth/verify', undefined, {
      address: k.address,
      pubKey: k.pubKey,
      signatureBase64: Buffer.alloc(64, 1).toString('base64'),
      nonce,
    });
    expect(again.json()).toMatchObject({ error: { message: 'nonce is unknown, used or expired' } });

    const cookie = await signIn(c, k);
    const sig = cookie.split('.')[1] ?? '';
    const revoked = (token = INTERNAL_TOKEN, body: unknown = { sig }) =>
      c.app.inject({
        method: 'POST',
        url: '/v1/internal/session/revoked',
        remoteAddress: '127.0.0.1',
        headers: { authorization: `Bearer ${token}` },
        payload: body as Record<string, string>,
      });
    expect((await revoked()).json()).toEqual({ revoked: false });
    expect((await revoked('wrong-token-wrong-token-xx')).statusCode).toBe(401);
    expect((await revoked(INTERNAL_TOKEN, { sig: 'short' })).statusCode).toBe(400);
    const me = await get('/v1/auth/me', cookie);
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ address: k.address, x: null });
    expect(me.headers['cache-control']).toBe('no-store');
    const out = await send('POST', '/v1/auth/logout', cookie);
    expect(out.statusCode).toBe(204);
    expect(String(out.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await get('/v1/auth/me', cookie)).statusCode).toBe(401);
    expect((await get('/v1/auth/me', 'degen_session=forged.value')).statusCode).toBe(401);
    // services that check the cookie themselves (quests) learn about the sign-out
    expect((await revoked()).json()).toEqual({ revoked: true });
  });

  it('CSRF: foreign origins, cookie without origin and non-JSON bodies are refused', async () => {
    expect(
      (await send('PUT', '/v1/me/watchlist', userCookie, [], 'https://evil.example')).statusCode,
    ).toBe(403);
    expect((await send('PUT', '/v1/me/watchlist', userCookie, [], '')).statusCode).toBe(403);
    const form = await c.app.inject({
      method: 'PUT',
      url: '/v1/me/watchlist',
      headers: { cookie: userCookie, origin: ORIGIN, 'content-type': 'text/plain' },
      payload: '[]',
    });
    expect(form.statusCode).toBe(400);
  });

  it('personal routes: watchlist, terminal settings, tracked wallets', async () => {
    expect((await get('/v1/me/watchlist')).statusCode).toBe(401);
    expect((await get('/v1/me/watchlist', userCookie)).json()).toEqual([]);
    const put = await send('PUT', '/v1/me/watchlist', userCookie, [ids.ta, ids.ta2, ids.ta]);
    expect(put.json()).toEqual([ids.ta, ids.ta2]);
    expect((await send('PUT', '/v1/me/watchlist', userCookie, [ids.wallet])).statusCode).toBe(400);

    const def = (await get('/v1/me/settings/terminal', userCookie)).json() as {
      slippageBps: number;
      slippagePoolBps: number;
      hotkeys: boolean;
    };
    expect(def.slippageBps).toBe(1000);
    expect(def.slippagePoolBps).toBe(300);
    expect(def.hotkeys).toBe(false);
    const s = {
      presets: { buy: ['5', '25'], sell: ['50', '100'] },
      slippageBps: 100,
      pulseFilters: { minHolders: 10 },
      hotkeys: false,
      sound: true,
    };
    // a client that never sends slippagePoolBps gets the pool default back (P13, additive field)
    const withDefault = { ...s, slippagePoolBps: 300 };
    expect((await send('PUT', '/v1/me/settings/terminal', userCookie, s)).json()).toEqual(
      withDefault,
    );
    expect((await get('/v1/me/settings/terminal', userCookie)).json()).toEqual(withDefault);
    const pool = { ...s, slippagePoolBps: 150 };
    expect((await send('PUT', '/v1/me/settings/terminal', userCookie, pool)).json()).toEqual(pool);
    expect((await get('/v1/me/settings/terminal', userCookie)).json()).toEqual(pool);
    expect(
      (await send('PUT', '/v1/me/settings/terminal', userCookie, { ...s, slippagePoolBps: 9000 }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send('PUT', '/v1/me/settings/terminal', userCookie, { ...s, slippageBps: 6000 }))
        .statusCode,
    ).toBe(400);

    const tracked = await send('PUT', '/v1/me/tracked-wallets', userCookie, [
      { address: ids.wallet, label: 'whale‮', color: '#ff0000' },
      { address: ids.owner, label: 'x', color: 'red' },
    ]);
    expect(tracked.json()).toEqual([
      { address: ids.wallet, label: 'whale', color: '#ff0000' },
      { address: ids.owner, label: 'x', color: '#5aa9ff' },
    ]);
  });

  it('comments, likes, profiles, reports', async () => {
    const post = await send('POST', '/v1/comments', userCookie, {
      ta: ids.ta,
      body: 'gm​ trench\n\n\n\nbye',
    });
    expect(post.statusCode).toBe(200);
    const cm = post.json() as { id: string; body: string; likes: number };
    expect(cm.body).toBe('gm trench\n\nbye');
    // 1 comment per 10 s
    expect(
      (await send('POST', '/v1/comments', userCookie, { ta: ids.ta, body: 'again' })).statusCode,
    ).toBe(429);
    expect(
      (
        await send('POST', '/v1/comments', modCookie, {
          ta: ids.ta,
          body: 'img',
          imageUrl: 'https://evil.example/a.png',
        })
      ).statusCode,
    ).toBe(400);
    const like = await send('POST', `/v1/comments/${cm.id}/like`, modCookie);
    expect(like.json()).toMatchObject({ likes: 1, likedByMe: true });
    const list = (await get(`/v1/comments?ta=${ids.ta}`, modCookie)).json() as {
      items: Array<{ id: string; likedByMe: boolean }>;
    };
    expect(list.items[0]).toMatchObject({ id: cm.id, likedByMe: true });
    // P11: one address's comments across tokens, and the reply count on the token
    const mine = (await get(`/v1/comments?author=${keys[1]!.address}`)).json() as {
      items: Array<{ id: string; ta: string }>;
    };
    expect(mine.items.map((x) => x.id)).toContain(cm.id);
    expect((await get('/v1/comments')).statusCode).toBe(400);
    const withReplies = (await get(`/v1/tokens/${ids.ta}`)).json() as {
      replies: number;
      nsfwReports: number;
    };
    expect(withReplies.replies).toBeGreaterThanOrEqual(1);
    expect(withReplies.nsfwReports).toBe(0);

    const prof = await send('PUT', '/v1/profiles/me', userCookie, {
      displayName: 'Ops‮',
      bio: 'line1\nline2',
    });
    expect(prof.json()).toMatchObject({ displayName: 'Ops', bio: 'line1\nline2' });
    expect(
      (
        await send('POST', '/v1/reports', userCookie, {
          kind: 'comment',
          id: cm.id,
          reason: 'spam',
          note: 'test',
        })
      ).json(),
    ).toEqual({ ok: true });
    // P11: an open nsfw report shows up as a count of distinct reporters
    for (const cookie of [userCookie, userCookie, modCookie])
      await send('POST', '/v1/reports', cookie, { kind: 'token', id: ids.ta, reason: 'nsfw' });
    expect(
      ((await get(`/v1/tokens/${ids.ta}`)).json() as { nsfwReports: number }).nsfwReports,
    ).toBe(2);
    // only the author or a moderator deletes
    expect(
      (await send('DELETE', `/v1/comments/${cm.id}`, await signIn(c, keys[2]!))).statusCode,
    ).toBe(403);
    expect((await send('DELETE', `/v1/comments/${cm.id}`, userCookie)).statusCode).toBe(204);
    expect(((await get(`/v1/comments?ta=${ids.ta}`)).json() as { items: unknown[] }).items).toEqual(
      [],
    );
  });

  it('moderation: hide/unhide/verify are moderator-only and logged', async () => {
    expect(
      (await send('POST', '/v1/admin/hide', userCookie, { kind: 'token', id: ids.ta })).statusCode,
    ).toBe(403);
    expect(
      (
        await send('POST', '/v1/admin/hide', modCookie, {
          kind: 'token',
          id: ids.ta,
          reason: 'test',
        })
      ).json(),
    ).toEqual({ ok: true, changed: 1 });
    const list = (await get('/v1/tokens?status=all')).json() as { items: Array<{ ta: string }> };
    expect(list.items.map((t) => t.ta)).not.toContain(ids.ta);
    expect((await get(`/v1/tokens/${ids.ta}`)).json()).toMatchObject({ hidden: true });
    const asMod = (await get('/v1/tokens?status=all&includeHidden=1', modCookie)).json() as {
      items: Array<{ ta: string }>;
    };
    expect(asMod.items.map((t) => t.ta)).toContain(ids.ta);
    expect(
      (await send('POST', '/v1/admin/unhide', modCookie, { kind: 'token', id: ids.ta })).json(),
    ).toEqual({ ok: true, changed: 1 });
    expect(
      (await send('POST', '/v1/admin/verify', modCookie, { kind: 'token', id: ids.ta })).json(),
    ).toEqual({ ok: true, changed: 1 });
    expect((await get(`/v1/tokens/${ids.ta}`)).json()).toMatchObject({
      hidden: false,
      verified: true,
    });
    const reports = (await get('/v1/admin/reports', modCookie)).json() as {
      items: Array<{ id: string }>;
    };
    expect(reports.items.length).toBeGreaterThan(0);
    expect(
      (
        await send('POST', `/v1/admin/reports/${reports.items[0]!.id}/resolve`, modCookie, {})
      ).json(),
    ).toEqual({ ok: true, changed: 1 });
    const log = (await get('/v1/admin/log', modCookie)).json() as {
      items: Array<{ action: string }>;
    };
    expect(log.items.map((l) => l.action)).toEqual(
      expect.arrayContaining(['hide', 'unhide', 'verify', 'resolve_report']),
    );
  });

  it('media: upload re-encodes to webp and serves it; non-images are refused', async () => {
    const png = await sharp({
      create: { width: 64, height: 32, channels: 4, background: '#5aa9ff' },
    })
      .png()
      .toBuffer();
    const boundary = '----degen';
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await c.app.inject({
      method: 'POST',
      url: '/v1/media',
      headers: {
        cookie: userCookie,
        origin: ORIGIN,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    expect(up.statusCode).toBe(200);
    const m = up.json() as { sha256: string; url: string; width: number; height: number };
    expect([m.width, m.height]).toEqual([64, 32]);
    expect(m.url).toBe(`${c.deps.env.mediaBaseUrl}/${m.sha256}.webp`);
    expect(c.media.files.has(`media/${m.sha256}.webp`)).toBe(true);
    const served = await get(`/media/${m.sha256}.webp`);
    expect(served.headers['content-type']).toBe('image/webp');
    expect(served.headers['cache-control']).toContain('immutable');
    const txt = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.svg"\r\nContent-Type: image/svg+xml\r\n\r\n<svg/>\r\n--${boundary}--\r\n`,
      ),
    ]);
    const bad = await c.app.inject({
      method: 'POST',
      url: '/v1/media',
      headers: {
        cookie: userCookie,
        origin: ORIGIN,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: txt,
    });
    expect(bad.statusCode).toBe(400);
    // the uploaded picture as avatar marks it referenced
    expect(
      (await send('PUT', '/v1/profiles/me', userCookie, { displayName: 'Ops', avatar: m.url }))
        .statusCode,
    ).toBe(200);
    const [row] = await c.sql<
      Array<{ referenced_at: Date | null }>
    >`select referenced_at from media where sha256 = ${m.sha256}`;
    expect(row?.referenced_at).not.toBeNull();
  });

  it('internal API: token + private network; quest checks and address meta', async () => {
    const q = (path: string, token = INTERNAL_TOKEN, remoteAddress = '127.0.0.1') =>
      c.app.inject({
        method: 'GET',
        url: path,
        remoteAddress,
        headers: { authorization: `Bearer ${token}` },
      });
    const creator = ids.wallet;
    expect(
      (await q(`/v1/internal/address/${creator}/meta`, 'wrong-token-wrong-token-xx')).statusCode,
    ).toBe(401);
    expect(
      (await q(`/v1/internal/address/${creator}/meta`, INTERNAL_TOKEN, '8.8.8.8')).statusCode,
    ).toBe(403);
    const meta = (await q(`/v1/internal/address/${creator}/meta`)).json() as {
      txCount: number;
      volumeQuote: string;
      xLinked: boolean;
    };
    expect(meta.txCount).toBeGreaterThan(0);
    expect(BigInt(meta.volumeQuote)).toBeGreaterThan(0n);
    // the public view carries the same on-chain facts and nothing about X or volume
    const pub = (await get(`/v1/wallets/${creator}/meta`)).json() as Record<string, unknown>;
    expect(Object.keys(pub).sort()).toEqual(['firstFunder', 'firstSeen', 'txCount']);
    expect(pub.txCount).toBe(meta.txCount);
    const check = async (quest: string, params?: unknown) =>
      (
        await q(
          `/v1/internal/quests/check?address=${creator}&quest=${quest}${params ? `&params=${encodeURIComponent(JSON.stringify(params))}` : ''}`,
        )
      ).json() as {
        done: boolean;
        progress: number;
        target: number;
        evidence: string[];
      };
    expect(await check('launch_token', { count: 2 })).toMatchObject({
      done: true,
      progress: 2,
      target: 2,
    });
    expect(await check('token_graduated')).toMatchObject({ done: true, progress: 1 });
    expect(await check('add_liquidity')).toMatchObject({ done: false });
    expect(await check('nft_trade')).toMatchObject({ done: true });
    // the creator's swaps in their own coin are wash and never count
    expect(await check('swap_volume', { min: '1000000' })).toMatchObject({
      done: false,
      progress: 0,
      target: 1,
    });
    expect(await check('curve_buy_count', { distinct: 1 })).toMatchObject({
      done: false,
      progress: 0,
    });
    expect(await check('use_app', { app: 'pump', count: 1 })).toMatchObject({ target: 1 });
    expect((await q(`/v1/internal/quests/check?address=${creator}&quest=nope`)).statusCode).toBe(
      400,
    );
    const hide = await c.app.inject({
      method: 'POST',
      url: '/v1/internal/hidden',
      remoteAddress: '127.0.0.1',
      headers: { authorization: `Bearer ${INTERNAL_TOKEN}` },
      payload: { operator: 'ops', items: [{ kind: 'profile', id: ids.owner, reason: 'bulk' }] },
    });
    expect(hide.json()).toEqual({ ok: true, changed: 1 });
  });

  it('X linking: PKCE redirect, callback stores the handle, one X per address (fake X)', async () => {
    c.fakeFetch.handler = async (url) => {
      if (url.startsWith('https://api.x.com/2/oauth2/token'))
        return Response.json({ access_token: 'tok', token_type: 'bearer' });
      if (url.startsWith('https://api.x.com/2/users/me'))
        return Response.json({
          data: {
            id: '4242',
            username: 'trench_ops',
            created_at: '2019-05-05T00:00:00.000Z',
            public_metrics: { followers_count: 77 },
          },
        });
      if (url.startsWith('https://api.x.com/2/oauth2/revoke'))
        return Response.json({ revoked: true });
      return new Response('nope', { status: 404 });
    };
    const link = async (cookie: string) => {
      const start = await c.app.inject({
        method: 'GET',
        url: `/v1/auth/x/start?return=${encodeURIComponent(`${ORIGIN}/settings`)}`,
        headers: { cookie },
      });
      expect(start.statusCode).toBe(302);
      const to = new URL(String(start.headers.location));
      expect(to.origin + to.pathname).toBe('https://x.com/i/oauth2/authorize');
      expect(to.searchParams.get('code_challenge_method')).toBe('S256');
      expect(to.searchParams.get('redirect_uri')).toBe(
        `${c.deps.env.publicUrl}/v1/auth/x/callback`,
      );
      const xCookie = String(start.headers['set-cookie']).split(';')[0] as string;
      const cb = await c.app.inject({
        method: 'GET',
        url: `/v1/auth/x/callback?code=abc&state=${to.searchParams.get('state')}`,
        headers: { cookie: `${cookie}; ${xCookie}` },
      });
      return new URL(String(cb.headers.location));
    };
    const ok = await link(userCookie);
    expect(ok.origin + ok.pathname).toBe(`${ORIGIN}/settings`);
    expect(ok.searchParams.get('x')).toBe('linked');
    expect((await get('/v1/auth/me', userCookie)).json()).toMatchObject({
      x: { handle: 'trench_ops' },
    });
    // the token was revoked and never stored
    expect(c.fetchCalls.some((f) => f.url.startsWith('https://api.x.com/2/oauth2/revoke'))).toBe(
      true,
    );
    const [row] = await c.sql<
      Array<Record<string, unknown>>
    >`select * from x_links where x_user_id = '4242'`;
    expect(Object.values(row ?? {})).not.toContain('tok');
    // P09: the faucet keys "one claim per X account" on the X user id of the internal meta
    const meta = (
      await c.app.inject({
        method: 'GET',
        url: `/v1/internal/address/${keys[1]!.address}/meta`,
        remoteAddress: '127.0.0.1',
        headers: { authorization: `Bearer ${INTERNAL_TOKEN}` },
      })
    ).json() as { xLinked: boolean; x: { id: string; handle: string } | null };
    expect(meta).toMatchObject({ xLinked: true, x: { id: '4242', handle: 'trench_ops' } });
    // same X account on another address → taken
    const taken = await link(modCookie);
    expect([taken.searchParams.get('x'), taken.searchParams.get('reason')]).toEqual([
      'error',
      'taken',
    ]);
    // a forged state is refused
    const bad = await c.app.inject({
      method: 'GET',
      url: '/v1/auth/x/callback?code=abc&state=forged',
      headers: { cookie: userCookie },
    });
    expect(new URL(String(bad.headers.location)).searchParams.get('reason')).toBe('state');
  });
});

// P19 finding 004: the quests functions have no fixed egress IP, so SETUP lets operators open
// INTERNAL_ALLOWED_IPS to the internet for the read-only checks. The moderation route keeps its own
// private-only allowlist, so a leaked token cannot hide tokens and comments from the internet.
describe.skipIf(!hasIntegrationEnv)('internal API opened to the internet (P19)', () => {
  let c: Ctx;
  beforeAll(async () => {
    c = await setup({ INTERNAL_ALLOWED_IPS: '0.0.0.0/0,::/0' });
  });
  afterAll(() => teardown(c));

  it('read-only checks answer any source, moderation only a private one', async () => {
    const keys = await testKeys();
    const addr = keys[1]!.address;
    const meta = await c.app.inject({
      method: 'GET',
      url: `/v1/internal/address/${addr}/meta`,
      remoteAddress: '8.8.8.8',
      headers: { authorization: `Bearer ${INTERNAL_TOKEN}` },
    });
    expect(meta.statusCode).toBe(200);
    const hide = (remoteAddress: string) =>
      c.app.inject({
        method: 'POST',
        url: '/v1/internal/hidden',
        remoteAddress,
        headers: { authorization: `Bearer ${INTERNAL_TOKEN}` },
        payload: { operator: 'ops', items: [{ kind: 'profile', id: addr }] },
      });
    const outside = await hide('8.8.8.8');
    expect(outside.statusCode).toBe(403);
    expect(outside.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect((await hide('2001:4860:4860::8888')).statusCode).toBe(403);
    const inside = await hide('10.1.2.3');
    expect(inside.json()).toEqual({ ok: true, changed: 1 });
  });
});
