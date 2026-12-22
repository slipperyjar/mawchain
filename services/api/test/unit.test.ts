/** Pure parts of the API: sessions, origins, X OAuth state, media, internal IP allowlist, client IP, quest params. */
import type { IncomingMessage } from 'node:http';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { toBech32 } from '@degen/sdk/address';
import { EMOJI_ALPHABET, toEmojiAddress } from '@degen/sdk/core';
import { originChecker } from '../src/origin.ts';
import { MAX_BYTES, mediaShaOf, processImage, sniffImage } from '../src/media.ts';
import { parseQuest, QUEST_TYPES } from '../src/quests.ts';
import { parseXUser, pkceChallenge, signXState, verifyXState } from '../src/routes/auth.ts';
import { searchTerm } from '../src/routes/explorer.ts';
import { ipAllowlist } from '../src/routes/internal.ts';
import { readCookie, sessionCookie, signSession, verifySession } from '../src/session.ts';
import { clientIp, proxyTrust } from '../src/net.ts';
import { ApiError } from '../src/errors.ts';

const SECRET = 'unit-test-session-secret-0123456789abcdef';
const addr = toBech32(new Uint8Array(20).fill(9));

describe('session cookie (02 §6)', () => {
  it('round-trips and rejects tampering, expiry and other secrets', () => {
    const exp = Date.now() + 60_000;
    const v = signSession({ addr, exp }, SECRET);
    expect(verifySession(v, SECRET)).toMatchObject({ addr, exp });
    expect(verifySession(v, `${SECRET}x`)).toBeNull();
    const [payload, sig] = v.split('.') as [string, string];
    const forged = Buffer.from(
      JSON.stringify({ addr: toBech32(new Uint8Array(20).fill(1)), exp }),
    ).toString('base64url');
    expect(verifySession(`${forged}.${sig}`, SECRET)).toBeNull();
    expect(verifySession(`${payload}.${sig}x`, SECRET)).toBeNull();
    expect(verifySession(v, SECRET, exp + 1)).toBeNull();
    expect(verifySession('garbage', SECRET)).toBeNull();
  });

  it('cookie attributes: Domain + Secure outside localnet', () => {
    expect(sessionCookie({ env: 'local' }, 'v', 10)).toBe(
      'degen_session=v; HttpOnly; SameSite=Lax; Path=/; Max-Age=10',
    );
    const prod = sessionCookie({ env: 'testnet' }, 'v', 10);
    expect(prod).toMatch(/; Domain=\.[a-z0-9.-]+; Secure$/);
    expect(readCookie('a=1; degen_session=abc.def; b=2', 'degen_session')).toBe('abc.def');
    expect(readCookie(undefined, 'x')).toBeNull();
  });
});

describe('origin allowlist (02 §1.8)', () => {
  it('testnet: own domain and extra origins, never localhost', () => {
    const ok = originChecker({ env: 'testnet', allowedOrigins: ['https://partner.example'] });
    const domain = sessionCookie({ env: 'testnet' }, 'v', 1).match(
      /Domain=\.([^;]+)/,
    )?.[1] as string;
    expect(ok(`https://${domain}`)).toBe(true);
    expect(ok(`https://pump.${domain}`)).toBe(true);
    expect(ok(`https://evil${domain}`)).toBe(false);
    expect(ok(`http://pump.${domain}`)).toBe(false);
    expect(ok('https://partner.example')).toBe(true);
    expect(ok('http://localhost:1')).toBe(false);
    expect(ok('http://localhost:3000')).toBe(false);
    expect(ok('http://127.0.0.1:3009')).toBe(false);
    expect(ok('https://evil.example')).toBe(false);
  });

  it('devnet: the app ports on localhost only', () => {
    const ok = originChecker({ env: 'devnet', allowedOrigins: [] });
    expect(ok('http://localhost:3000')).toBe(true);
    expect(ok('http://127.0.0.1:3009')).toBe(true);
    expect(ok('http://localhost:5999')).toBe(false);
    expect(ok('http://localhost')).toBe(false);
  });

  it('local: any localhost port', () => {
    const ok = originChecker({ env: 'local', allowedOrigins: [] });
    expect(ok('http://localhost:5999')).toBe(true);
    expect(ok('http://127.0.0.1:3000')).toBe(true);
    expect(ok('http://localhost.evil.com')).toBe(false);
  });
});

describe('X OAuth helpers', () => {
  it('state cookie is signed and expires', () => {
    const s = {
      state: 'st',
      verifier: 'v'.repeat(64),
      addr,
      ret: 'https://x.io/',
      exp: Date.now() + 1000,
    };
    const c = signXState(s, SECRET);
    expect(verifyXState(c, SECRET)).toEqual(s);
    expect(verifyXState(c, 'other-secret-other-secret-other-secret')).toBeNull();
    expect(verifyXState(c, SECRET, s.exp + 1)).toBeNull();
    expect(verifyXState(`${c}x`, SECRET)).toBeNull();
    expect(verifyXState(null, SECRET)).toBeNull();
    // a session cookie can never pass as an X state cookie (different HMAC key)
    expect(verifyXState(signSession({ addr, exp: s.exp }, SECRET), SECRET)).toBeNull();
  });

  it('PKCE S256 challenge (RFC 7636 appendix B vector)', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('users/me parsing keeps only safe fields', () => {
    expect(
      parseXUser({
        data: {
          id: '123',
          username: 'trench_ops',
          created_at: '2020-01-02T00:00:00.000Z',
          public_metrics: { followers_count: 42 },
        },
      }),
    ).toEqual({
      id: '123',
      handle: 'trench_ops',
      createdAt: new Date('2020-01-02T00:00:00.000Z'),
      followers: 42,
    });
    expect(() => parseXUser({ data: { id: '1', username: '<script>' } })).toThrow();
    expect(() => parseXUser({ data: { id: 'abc', username: 'ok' } })).toThrow();
    expect(
      parseXUser({
        data: {
          id: '1',
          username: 'ok',
          created_at: 'nope',
          public_metrics: { followers_count: -1 },
        },
      }),
    ).toMatchObject({ createdAt: null, followers: null });
  });
});

describe('media (02 §7)', () => {
  it('sniffs magic bytes', () => {
    expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(
      'png',
    );
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(sniffImage(Buffer.from('GIF89a......'))).toBe('gif');
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
  });

  it('re-encodes to webp, bounds the size, strips metadata, hashes the output', async () => {
    const big = await sharp({
      create: { width: 3000, height: 1500, channels: 3, background: '#4a5a3a' },
    })
      .withMetadata({ exif: { IFD0: { Artist: 'secret' } } })
      .jpeg()
      .toBuffer();
    const img = await processImage(big, 'image');
    expect([img.width, img.height]).toEqual([1024, 512]);
    expect(sniffImage(img.body)).toBe('webp');
    expect(img.sha256).toMatch(/^[0-9a-f]{64}$/);
    const meta = await sharp(img.body).metadata();
    expect(meta.exif).toBeUndefined();
    const banner = await processImage(big, 'banner');
    expect(banner.width).toBe(1500);
  });

  it('rejects non-images and oversized files', async () => {
    await expect(processImage(Buffer.from('hello'), 'image')).rejects.toBeInstanceOf(ApiError);
    const huge = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(2 * 1024 * 1024),
    ]);
    await expect(processImage(huge, 'image')).rejects.toThrow(/larger than 2 MB/);
  });

  it('refuses images over the decode budget before decoding them', async () => {
    // 6000 × 4500 = 27 MP of one color: a few KB of PNG.
    const wide = await sharp({
      create: { width: 6000, height: 4500, channels: 3, background: '#000000' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(wide.length).toBeLessThan(MAX_BYTES.static);
    await expect(processImage(wide, 'image')).rejects.toThrow(/larger than 25 megapixels/);
  });

  it('counts every frame of an animation against the decode budget', async () => {
    // 1000 × 1000 per frame × 30 frames = 30 MP, although one frame is well under the budget.
    // Frames differ, or the encoder would merge them.
    const frames = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        sharp({
          create: { width: 1000, height: 1000, channels: 3, background: { r: i * 8, g: 0, b: 0 } },
        })
          .png()
          .toBuffer(),
      ),
    );
    const anim = await sharp(frames, { join: { animated: true } })
      .gif({ effort: 1 })
      .toBuffer();
    expect(anim.length).toBeLessThan(MAX_BYTES.gif);
    expect((await sharp(anim).metadata()).pages).toBe(30);
    await expect(processImage(anim, 'image')).rejects.toThrow(/larger than 25 megapixels/);
  });

  it('recognizes only our media URLs', () => {
    const sha = 'a'.repeat(64);
    expect(mediaShaOf(`https://media.x.io/${sha}.webp`, 'https://media.x.io')).toBe(sha);
    expect(mediaShaOf(`https://evil.io/${sha}.webp`, 'https://media.x.io')).toBeNull();
    expect(mediaShaOf(`https://media.x.io/${sha}.png`, 'https://media.x.io')).toBeNull();
    expect(mediaShaOf(null, 'https://media.x.io')).toBeNull();
  });
});

describe('internal API guard', () => {
  it('private networks by default, explicit list otherwise', () => {
    const priv = ipAllowlist([]);
    for (const ip of [
      '10.0.0.5',
      '192.168.1.2',
      '172.20.0.3',
      '127.0.0.1',
      '::1',
      '::ffff:10.1.1.1',
    ])
      expect(priv(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '2001:db8::1', 'junk']) expect(priv(ip), ip).toBe(false);
    const list = ipAllowlist(['203.0.113.7', '198.51.100.0/24']);
    expect(list('203.0.113.7')).toBe(true);
    expect(list('198.51.100.200')).toBe(true);
    expect(list('10.0.0.1')).toBe(false);
    expect(() => ipAllowlist(['not-an-ip'])).toThrow(/INTERNAL_ALLOWED_IPS/);
  });
});

describe('client IP behind proxies', () => {
  const req = (xff: string | undefined, remote = '127.0.0.1') =>
    ({
      headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
      socket: { remoteAddress: remote },
    }) as unknown as IncomingMessage;
  it('trusts only the configured hops from the right, behind a private peer', () => {
    // client spoofs 10.0.0.1, nginx appends the real address
    expect(clientIp(req('10.0.0.1, 203.0.113.9'), 1)).toBe('203.0.113.9');
    // CDN in front of nginx: the CDN appended the client, nginx appended the CDN edge
    expect(clientIp(req('10.0.0.1, 203.0.113.9, 198.51.100.1'), 2)).toBe('203.0.113.9');
    // docker bridge peer counts as a private proxy
    expect(clientIp(req('203.0.113.9', '172.18.0.1'), 1)).toBe('203.0.113.9');
    // no proxies configured, no header, or a public peer: the socket address
    expect(clientIp(req('203.0.113.9'), 0)).toBe('127.0.0.1');
    expect(clientIp(req(undefined), 1)).toBe('127.0.0.1');
    expect(clientIp(req('10.0.0.1', '198.51.100.7'), 1)).toBe('198.51.100.7');
    // more hops configured than present: the leftmost entry
    expect(clientIp(req('203.0.113.9'), 3)).toBe('203.0.113.9');
  });

  it("gives Fastify's req.ip the same answer", async () => {
    const app = Fastify({ trustProxy: proxyTrust(1) });
    app.get('/ip', (r) => ({ ip: r.ip }));
    const ip = async (xff: string, remoteAddress = '127.0.0.1') =>
      (
        (
          await app.inject({ url: '/ip', headers: { 'x-forwarded-for': xff }, remoteAddress })
        ).json() as {
          ip: string;
        }
      ).ip;
    expect(await ip('10.0.0.1, 203.0.113.9')).toBe('203.0.113.9');
    expect(await ip('10.0.0.1', '198.51.100.7')).toBe('198.51.100.7');
    await app.close();
  });
});

describe('quest params (02 §12)', () => {
  it('knows all 14 quest types with defaults', () => {
    expect(QUEST_TYPES).toHaveLength(14);
    expect(parseQuest('launch_token', undefined)).toEqual({
      type: 'launch_token',
      params: { count: 1 },
    });
    expect(parseQuest('curve_buy_count', '{"distinct":5}').params).toEqual({ distinct: 5 });
    expect(parseQuest('validator_active', '{}').params).toEqual({ days: 7, uptime: 95 });
    expect(parseQuest('use_app', '{"app":"trade","count":10}').params).toEqual({
      app: 'trade',
      count: 10,
    });
  });

  it('rejects unknown types, bad JSON and unknown params', () => {
    expect(() => parseQuest('mine_bitcoin', undefined)).toThrow(/unknown quest/);
    expect(() => parseQuest('swap_volume', '{')).toThrow(/JSON/);
    expect(() => parseQuest('swap_volume', '{}')).toThrow(/min/);
    expect(() => parseQuest('swap_volume', '{"min":"1.5"}')).toThrow(/integer/);
    expect(() => parseQuest('use_app', '{"app":"casino"}')).toThrow();
    expect(() => parseQuest('launch_token', '{"count":1,"extra":true}')).toThrow();
  });
});

describe('search term (02 §3, emoji addresses 02 §8.1)', () => {
  it('reads an emoji address as the account it spells, with spaces and VS16 ignored', () => {
    const emoji = toEmojiAddress(addr);
    expect(searchTerm(emoji)).toBe(addr);
    expect(searchTerm(`  ${[...emoji].join(' ')}  `)).toBe(addr);
    expect(searchTerm([...emoji].map((e) => `${e}\uFE0F`).join(''))).toBe(addr);
  });

  it('keeps a broken emoji address, plain text and addresses as typed (cleaned)', () => {
    const emoji = [...toEmojiAddress(addr)];
    const other = EMOJI_ALPHABET.find((e) => e !== emoji[0]) ?? '';
    const typo = [other, ...emoji.slice(1)].join('');
    expect(searchTerm(typo)).toBe(typo);
    expect(searchTerm(' pepe\u202e ')).toBe('pepe');
    expect(searchTerm(addr)).toBe(addr);
    expect(searchTerm('')).toBe('');
  });
});
