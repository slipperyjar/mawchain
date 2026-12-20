/**
 * P15 additions to the API (02 §3, §7): collection folders and allowlists through
 * `POST /media/collection`, `kind=nft` uploads, allowlist lookup by root, collection holders,
 * floor/volume history, trending windows, creator/verified filters, profile banners, wallet
 * listings and offers. Runs on the replayed e2e fixture like api.test.ts.
 */
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toBech32 } from '@degen/sdk/address';
import { buildTree, proof, verify } from '@degen/sdk/merkle';
import { hasIntegrationEnv } from '@degen/service-shared/testing';
import { ORIGIN, setup, signIn, teardown, testKeys, type Ctx, type TestKey } from './helpers.ts';

const acct = (n: number) => toBech32(new Uint8Array(20).fill(n));

describe.skipIf(!hasIntegrationEnv)('API · NFT market (P15)', () => {
  let c: Ctx;
  let keys: TestKey[];
  let cookie: string;
  let collection: string;
  let creator: string;
  let owner: string;
  /** a collection created by keys[1] (inserted directly) for the profile tests */
  const mine = toBech32(new Uint8Array(32).fill(0x51));

  beforeAll(async () => {
    c = await setup();
    keys = await testKeys();
    cookie = await signIn(c, keys[1]!);
    const [col] = await c.sql<
      Array<{ address: string; creator: string }>
    >`select address, creator from nft_collections order by created_height limit 1`;
    collection = col!.address;
    creator = col!.creator;
    const [it0] = await c.sql<
      Array<{ owner: string }>
    >`select owner from nft_items where collection = ${collection} limit 1`;
    owner = it0!.owner;
    await c.sql`insert into nft_collections (address, creator, symbol, name, description, max_supply, royalty_bps,
        royalty_recipient, transferable, admin_mint, created_height, created_at)
      values (${mine}, ${keys[1]!.address}, 'MINE', 'Mine', '', 5, 0, ${keys[1]!.address}, true, false, 1, now())`;
  });
  afterAll(() => teardown(c));

  const get = (url: string) => c.app.inject({ method: 'GET', url });
  const send = (method: 'POST' | 'PUT', url: string, payload: unknown, withCookie = true) =>
    c.app.inject({
      method,
      url,
      headers: { origin: ORIGIN, ...(withCookie ? { cookie } : {}) },
      payload: payload as object,
    });

  async function upload(kind: 'nft' | 'image' | 'banner', color: string): Promise<string> {
    const png = await sharp({ create: { width: 48, height: 48, channels: 4, background: color } })
      .png()
      .toBuffer();
    const boundary = '----degen-p15';
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\n${kind}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await c.app.inject({
      method: 'POST',
      url: '/v1/media',
      headers: {
        cookie,
        origin: ORIGIN,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { url: string }).url;
  }

  it('new GET endpoints and parameters answer 200 with schema-valid bodies', async () => {
    const urls = [
      ...['h1', 'h24', 'd7'].map((w) => `/v1/nft/collections?sort=trending&window=${w}`),
      `/v1/nft/collections?creator=${creator}`,
      '/v1/nft/collections?verified=1',
      `/v1/nft/collections/${collection}/holders`,
      `/v1/nft/collections/${collection}/holders?limit=100`,
      `/v1/nft/collections/${collection}/history?tf=1h`,
      `/v1/nft/collections/${collection}/history?tf=1d`,
      `/v1/wallets/${owner}/nfts?listed=1`,
      `/v1/wallets/${owner}/nft-offers?side=made`,
      `/v1/wallets/${owner}/nft-offers?side=received`,
    ];
    for (const url of urls) {
      const res = await get(url);
      expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
    }
  });

  it('creator filter lists only that creator; holders add up to the minted supply', async () => {
    const list = (await get(`/v1/nft/collections?creator=${creator}`)).json() as {
      items: Array<{ creator: string }>;
    };
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items.every((x) => x.creator === creator)).toBe(true);
    const none = (await get(`/v1/nft/collections?creator=${acct(0x77)}`)).json() as {
      items: unknown[];
    };
    expect(none.items).toEqual([]);

    const [col] = await c.sql<
      Array<{ minted: number }>
    >`select minted from nft_collections where address = ${collection}`;
    const holders = (
      await get(`/v1/nft/collections/${collection}/holders?limit=100`)
    ).json() as Array<{
      count: number;
      pct: string;
    }>;
    expect(holders.reduce((s, h) => s + h.count, 0)).toBe(col!.minted);
    for (let i = 1; i < holders.length; i++)
      expect(holders[i - 1]!.count).toBeGreaterThanOrEqual(holders[i]!.count);
  });

  it('history: 168 hourly or 90 daily points, oldest first, sales add up', async () => {
    const h = (await get(`/v1/nft/collections/${collection}/history?tf=1h`)).json() as Array<{
      t: number;
      volume: string;
      sales: number;
    }>;
    expect(h).toHaveLength(168);
    for (let i = 1; i < h.length; i++) expect(h[i]!.t - h[i - 1]!.t).toBe(3_600_000);
    const d = (await get(`/v1/nft/collections/${collection}/history?tf=1d`)).json() as unknown[];
    expect(d).toHaveLength(90);
    const [s] = await c.sql<Array<{ n: number }>>`
      select count(*)::int as n from nft_sales where collection = ${collection} and ts > now() - interval '7 days'`;
    // the fixture is older than 7 days unless it was replayed recently: both sides agree either way
    const inside = h.reduce((acc, p) => acc + p.sales, 0);
    expect(inside).toBe(s!.n);
  });

  it('kind=nft uploads use their own quota', async () => {
    const url = await upload('nft', '#334422');
    const sha = /([0-9a-f]{64})\.webp$/.exec(url)?.[1];
    const [row] = await c.sql<
      Array<{ kind: string }>
    >`select kind from media where sha256 = ${sha!}`;
    expect(row?.kind).toBe('nft');
  });

  it('POST /media/collection publishes immutable documents and allowlists', async () => {
    const art = [await upload('nft', '#112233'), await upload('nft', '#445566')];
    const avatar = await upload('image', '#778899');
    const hidden = await upload('nft', '#000000');
    const list = [keys[1]!.address, acct(3), acct(2), acct(3)];
    const res = await send('POST', '/v1/media/collection', {
      image: avatar,
      description: 'Rats\u202E of the trench',
      items: [
        {
          name: 'Rat #1',
          image: art[0],
          attributes: [
            { trait_type: 'Fur', value: 'Mud' },
            { trait_type: 'Fur', value: 'Dup' },
            { trait_type: 'Level', value: 3 },
            { trait_type: '', value: 'x' },
          ],
        },
        { name: '\u200B', image: art[1] },
      ],
      placeholder: { name: 'Unrevealed', image: hidden },
      allowlists: [{ addresses: list }],
    });
    expect(res.statusCode, res.body).toBe(200);
    const up = res.json() as {
      tmpId: string;
      imageUri: string;
      baseUri: string;
      placeholderUri: string;
      count: number;
      allowlists: Array<{ root: string; uri: string; count: number }>;
    };
    const base = c.deps.env.nftUriBase;
    expect(base.startsWith('https://')).toBe(true);
    expect(up.tmpId).toMatch(/^[0-9a-f]{32}$/);
    expect(up.baseUri).toBe(`${base}/collections/${up.tmpId}/`);
    expect(up.placeholderUri).toBe(`${base}/collections/${up.tmpId}/placeholder.json`);
    expect(up.imageUri).toMatch(new RegExp(`^${base.replace(/\./g, '\\.')}/[0-9a-f]{64}\\.webp$`));
    expect(up.count).toBe(2);

    // item documents: cleaned text, one value per trait type, empty ones dropped
    const doc1 = JSON.parse(
      c.media.files.get(`media/collections/${up.tmpId}/1.json`)!.toString(),
    ) as Record<string, unknown>;
    expect(doc1).toEqual({
      name: 'Rat #1',
      image: `${base}/${/([0-9a-f]{64})\.webp$/.exec(art[0]!)![1]}.webp`,
      description: 'Rats of the trench',
      attributes: [
        { trait_type: 'Fur', value: 'Mud' },
        { trait_type: 'Level', value: '3' },
      ],
    });
    const doc2 = JSON.parse(
      c.media.files.get(`media/collections/${up.tmpId}/2.json`)!.toString(),
    ) as { name: string };
    expect(doc2.name).toBe('#2');
    expect(c.media.files.has(`media/collections/${up.tmpId}/placeholder.json`)).toBe(true);

    // allowlist: sorted unique addresses, root per 01 §10 (= SDK merkle), served by root
    const expected = [...new Set(list)].sort();
    const tree = buildTree(expected);
    expect(up.allowlists).toEqual([
      { root: tree.rootHex, uri: `${base}/allowlists/${tree.rootHex}.json`, count: 3 },
    ]);
    const al = (await get(`/v1/nft/allowlists/${tree.rootHex}`)).json() as {
      root: string;
      addresses: string[];
    };
    expect(al.addresses).toEqual(expected);
    const p = proof(buildTree(al.addresses), keys[1]!.address);
    expect(p && verify(tree.rootHex, keys[1]!.address, p)).toBe(true);
    expect((await get(`/v1/nft/allowlists/${'0'.repeat(64)}`)).statusCode).toBe(404);

    // the local API serves the documents like the media CDN would
    const served = await get(`/media/collections/${up.tmpId}/1.json`);
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toContain('application/json');
    expect((await get(`/media/allowlists/${tree.rootHex}.json`)).statusCode).toBe(200);
    expect((await get(`/media/collections/${up.tmpId}/../../x.json`)).statusCode).toBe(404);

    // every referenced image stopped being an orphan
    const refs = await c.sql<Array<{ n: number }>>`
      select count(*)::int as n from media where referenced_at is not null
        and sha256 = any(${[...art, avatar, hidden].map((u) => /([0-9a-f]{64})/.exec(u)![1]!)}::text[])`;
    expect(refs[0]!.n).toBe(4);
  });

  it('POST /media/collection refuses foreign images, bad addresses, empty bodies, no session', async () => {
    const art = await upload('nft', '#223344');
    const bad = [
      { items: [{ name: 'x', image: 'https://evil.example/a.png' }] },
      { allowlists: [{ addresses: [toBech32(new Uint8Array(32).fill(1))] }] },
      {},
    ];
    for (const body of bad) {
      const res = await send('POST', '/v1/media/collection', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    const anon = await send(
      'POST',
      '/v1/media/collection',
      { items: [{ name: 'x', image: art }] },
      false,
    );
    expect(anon.statusCode).toBe(401);
  });

  it('collection banner: creator only, shows up on the collection', async () => {
    const banner = await upload('banner', '#556677');
    const other = await send('PUT', `/v1/nft/collections/${collection}/profile`, { banner });
    expect(other.statusCode).toBe(403);
    const foreign = await send('PUT', `/v1/nft/collections/${mine}/profile`, {
      banner: 'https://evil.example/b.png',
    });
    expect(foreign.statusCode).toBe(400);
    const ok = await send('PUT', `/v1/nft/collections/${mine}/profile`, { banner });
    expect(ok.statusCode, ok.body).toBe(200);
    const col = (await get(`/v1/nft/collections/${mine}`)).json() as { banner: string | null };
    expect(col.banner).toBe(banner);
    const listed = (await get(`/v1/nft/collections?creator=${keys[1]!.address}`)).json() as {
      items: Array<{ address: string; banner: string | null }>;
    };
    expect(listed.items.find((x) => x.address === mine)?.banner).toBe(banner);
  });

  it('wallet lists: listed items and received offers follow the market tables', async () => {
    const [l] = await c.sql<Array<{ seller: string; nft_id: string; collection: string }>>`
      select seller, nft_id, collection from nft_listings where active and (expires_at is null or expires_at > now()) limit 1`;
    if (l) {
      const page = (await get(`/v1/wallets/${l.seller}/nfts?listed=1`)).json() as {
        items: Array<{ id: string; listing: { seller: string } | null }>;
      };
      expect(page.items.some((x) => x.id === l.nft_id)).toBe(true);
      expect(page.items.every((x) => x.listing?.seller === l.seller)).toBe(true);
    }
    // a collection offer by someone else shows up as received for every holder of the collection
    await c.sql`insert into nft_offers (id, kind, collection, nft_id, bidder, price_per_item, quantity, remaining, created_height, created_at)
      values (990001, 'collection', ${collection}, null, ${acct(0x42)}, 5000000, 2, 2, 1, now())`;
    const received = (await get(`/v1/wallets/${owner}/nft-offers?side=received`)).json() as Array<{
      id: number;
    }>;
    expect(received.some((o) => o.id === 990001)).toBe(true);
    const made = (await get(`/v1/wallets/${acct(0x42)}/nft-offers?side=made`)).json() as Array<{
      id: number;
    }>;
    expect(made.map((o) => o.id)).toEqual([990001]);
    const self = (
      await get(`/v1/wallets/${acct(0x42)}/nft-offers?side=received`)
    ).json() as unknown[];
    expect(self).toEqual([]);
  });

  it("activity: one item's history and a wallet's NFT activity", async () => {
    const [a] = await c.sql<
      Array<{ nft_id: string; from_addr: string | null; to_addr: string | null }>
    >`
      select nft_id, from_addr, to_addr from nft_activity
      where collection = ${collection} and nft_id is not null order by height desc limit 1`;
    expect(a).toBeDefined();
    const item = (
      await get(`/v1/nft/collections/${collection}/activity?nft=${a!.nft_id}`)
    ).json() as {
      items: Array<{ nftId: string }>;
    };
    expect(item.items.length).toBeGreaterThan(0);
    expect(item.items.every((x) => x.nftId === a!.nft_id)).toBe(true);
    expect((await get(`/v1/nft/collections/${collection}/activity?nft=0`)).statusCode).toBe(400);

    const who = (a!.to_addr ?? a!.from_addr) as string;
    const first = (await get(`/v1/wallets/${who}/nft-activity?limit=1`)).json() as {
      items: Array<{ id: string; from: string | null; to: string | null }>;
      next: string | null;
    };
    expect(first.items).toHaveLength(1);
    expect(first.items.every((x) => x.from === who || x.to === who)).toBe(true);
    const [cnt] = await c.sql<Array<{ n: number }>>`
      select count(*)::int as n from nft_activity where from_addr = ${who} or to_addr = ${who}`;
    const n = cnt?.n ?? 0;
    if (n > 1) {
      expect(first.next).not.toBeNull();
      const second = (
        await get(
          `/v1/wallets/${who}/nft-activity?limit=1&cursor=${encodeURIComponent(first.next!)}`,
        )
      ).json() as { items: Array<{ id: string }> };
      expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    }
    expect((await get(`/v1/wallets/${acct(0x43)}/nft-activity`)).json()).toEqual({
      items: [],
      next: null,
    });
  });
});
