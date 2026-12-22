/**
 * MOCK Indexer API + WebSocket server (02 §3–§4), strictly typed with @degen/types. Apps use it
 * until P06 ships (`pnpm --filter @degen/sdk mock`, port 8080); SDK and React tests start it
 * in-process on a random port.
 *
 * What is real: every endpoint and DTO of 02 §3, the WS protocol of 02 §4 (sub/unsub/ping, seq per
 * channel, 200-subscription limit, server ping, idle close), ADR-036 sign-in with a real signature
 * check (02 §6), CORS with credentials for localhost, `{error:{code,message}}` bodies (02 §1.5),
 * cursor pagination (02 §1.4). What is simulated: the data (a deterministic market driven by the
 * SDK's chain math), sessions (in memory, no HMAC), media (bytes hashed, nothing stored), reports.
 * Every response carries `x-degen-mock: 1`.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type {
  Address,
  Comment,
  NameRecord,
  NftItem,
  Page,
  PulseColumn,
  SearchResult,
  Session,
  TerminalSettings,
  Timeframe,
  TokenAddress,
  TokenProfile,
  TokenWithStats,
  TrackedWallet,
  Window,
  WsChannel,
  WsClientMessage,
  WsServerMessage,
} from '@degen/types';
import { WS_LIMITS } from '@degen/types';
import { BRAND } from '@degen/config';
import { addressKind } from '../src/address.ts';
import { fromEmojiAddress, isEmojiAddress } from '../src/emoji.ts';
import { buildSignInMessage, verifyAdr036 } from '../src/auth.ts';
import { cleanText } from '../src/text.ts';
import {
  MockChain,
  TIMEFRAME_MS,
  paginate,
  type MockDataOptions,
  type MockEvent,
  type MockToken,
} from './mock/data.ts';

export { MockChain, mockAccount, mockTxHash } from './mock/data.ts';
export type { MockDataOptions, MockEvent } from './mock/data.ts';

export interface MockServerOptions extends MockDataOptions {
  port?: number;
  host?: string;
  /** Market tick (one block) in ms; 0 disables the timer (tests call `tick()`). Default 1000. */
  tickMs?: number;
  /** Server → client ping interval (default 02 §4: 20 s). */
  pingMs?: number;
  /** Close a WS connection after this much client silence (default 02 §4: 45 s). */
  idleCloseMs?: number;
  /** Log requests to stdout. */
  log?: boolean;
}

export interface MockServer {
  /** REST base, with `/v1`. */
  readonly url: string;
  /** WebSocket URL. */
  readonly wsUrl: string;
  readonly port: number;
  readonly chain: MockChain;
  /** Advances the market by one block and fans out the WS events. */
  tick(): MockEvent[];
  /** Creates a new curve token and publishes `tokens:new` and `pulse:new`. */
  launch(creator?: Address): MockEvent[];
  /** Publishes on a channel (next seq of that channel). */
  publish(ch: WsChannel, data: unknown): void;
  /** Skips `count` seq numbers on a channel, so the next message shows a gap (tests `onGap`). */
  skipSeq(ch: WsChannel, count?: number): void;
  /** Publishes `tx:{hash}` as if the indexer saw the tx included. */
  includeTx(hash: string, height: number, code?: number): void;
  /** The next `times` requests whose path starts with `pathPrefix` fail with `status`. */
  failNext(pathPrefix: string, status: number, times?: number): void;
  /** Drops every WS connection (clients should reconnect and resubscribe). */
  dropConnections(): void;
  /** Number of open WS connections and their subscriptions. */
  connections(): Array<{ subs: string[] }>;
  close(): Promise<void>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;
const SESSION_COOKIE = 'degen_session';
const SESSION_TTL_MS = 30 * 86_400_000;
const NONCE_TTL_MS = 5 * 60_000;
const TIMEFRAMES = Object.keys(TIMEFRAME_MS) as Timeframe[];
const WINDOWS: Window[] = ['m5', 'h1', 'h6', 'h24'];
const PULSE: PulseColumn[] = ['new', 'stretch', 'migrated'];
const TA_RE = 'maw1[02-9ac-hj-np-z]{52,}';
const ADDR_RE = 'maw1[02-9ac-hj-np-z]{38}';
const CHANNEL_RE = new RegExp(
  `^(status|blocks|tokens:new|token:${TA_RE}|trades:${TA_RE}|candles:${TA_RE}:(${TIMEFRAMES.join('|')})|pulse:(new|stretch|migrated)|wallet:${ADDR_RE}|trades:wallet:${ADDR_RE}|pool:[1-9]\\d*|nft:${TA_RE}|tx:[0-9A-Fa-f]{64})$`,
);

function intParam(v: string | null, name: string, def: number, min: number, max: number): number {
  if (v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new HttpError(400, 'BAD_REQUEST', `${name} must be an integer between ${min} and ${max}`);
  return n;
}

function oneOf<T extends string>(
  v: string | null,
  allowed: readonly T[],
  name: string,
  def?: T,
): T {
  if (v === null || v === '') {
    if (def !== undefined) return def;
    throw new HttpError(400, 'BAD_REQUEST', `${name} is required`);
  }
  if (!(allowed as readonly string[]).includes(v))
    throw new HttpError(400, 'BAD_REQUEST', `${name} must be one of ${allowed.join(', ')}`);
  return v as T;
}

function decParam(v: string | null, name: string): number | null {
  if (v === null || v === '') return null;
  if (!/^\d+(\.\d+)?$/.test(v))
    throw new HttpError(400, 'BAD_REQUEST', `${name} must be a decimal`);
  return Number(v);
}

async function readBody(req: IncomingMessage, max = 4 * 1024 * 1024 + 64 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new HttpError(413, 'BAD_REQUEST', 'request body is too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** Width and height from image headers (png, gif, webp, jpeg), or null when the magic bytes are unknown. */
function imageInfo(
  b: Buffer,
): { kind: 'png' | 'gif' | 'webp' | 'jpeg'; width: number; height: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47)
    return { kind: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString('latin1', 0, 4) === 'GIF8')
    return { kind: 'gif', width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (
    b.length > 30 &&
    b.toString('latin1', 0, 4) === 'RIFF' &&
    b.toString('latin1', 8, 12) === 'WEBP'
  ) {
    const fmt = b.toString('latin1', 12, 16);
    if (fmt === 'VP8X')
      return { kind: 'webp', width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (fmt === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return { kind: 'webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (fmt === 'VP8 ')
      return {
        kind: 'webp',
        width: b.readUInt16LE(26) & 0x3fff,
        height: b.readUInt16LE(28) & 0x3fff,
      };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let off = 2;
    while (off + 9 < b.length) {
      if (b[off] !== 0xff) return null;
      const marker = b[off + 1] as number;
      const len = b.readUInt16BE(off + 2);
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return { kind: 'jpeg', height: b.readUInt16BE(off + 5), width: b.readUInt16BE(off + 7) };
      }
      off += 2 + len;
    }
  }
  return null;
}

export async function startMockServer(opts: MockServerOptions = {}): Promise<MockServer> {
  const chain = new MockChain(opts);
  const sessions = new Map<string, Session>();
  const nonces = new Map<string, { address: Address; message: string; exp: number }>();
  const failures: Array<{ prefix: string; status: number; left: number }> = [];
  const seqs = new Map<string, number>();
  const clients = new Map<WebSocket, { subs: Set<string>; lastSeen: number }>();
  const candleSubs = (): Timeframe[] => {
    const set = new Set<Timeframe>();
    for (const c of clients.values())
      for (const s of c.subs) if (s.startsWith('candles:')) set.add(s.split(':')[2] as Timeframe);
    return [...set];
  };

  // ---------------------------------------------------------------- WS fan-out
  function publish(ch: WsChannel, data: unknown): void {
    const seq = (seqs.get(ch) ?? 0) + 1;
    seqs.set(ch, seq);
    let frame: string | null = null;
    for (const [ws, c] of clients) {
      if (!c.subs.has(ch) || ws.readyState !== ws.OPEN) continue;
      frame ??= JSON.stringify({ ch, seq, ts: chain.now(), data } as WsServerMessage);
      ws.send(frame);
    }
  }
  const fanOut = (events: MockEvent[]) => {
    for (const e of events) publish(e.ch, e.data);
    return events;
  };

  // ---------------------------------------------------------------- HTTP helpers
  function token(ta: string): MockToken {
    const mt = chain.tokens.get(ta);
    if (!mt) throw new HttpError(404, 'NOT_FOUND', 'token not found');
    return mt;
  }
  function account(addr: string): Address {
    if (addressKind(addr) !== 'account') throw new HttpError(400, 'BAD_REQUEST', 'invalid address');
    return addr;
  }
  function cookieSession(req: IncomingMessage): Session | null {
    const raw = req.headers.cookie ?? '';
    const m = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`).exec(raw);
    const s = m ? sessions.get(m[1] as string) : undefined;
    if (!s || s.expiresAt < chain.now()) return null;
    return { ...s, name: chain.nameOf(s.address) };
  }
  function requireSession(req: IncomingMessage): Session {
    const s = cookieSession(req);
    if (!s) throw new HttpError(401, 'UNAUTHORIZED', 'sign in first');
    return s;
  }
  async function json<T>(req: IncomingMessage): Promise<T> {
    const type = req.headers['content-type'] ?? '';
    if (!type.startsWith('application/json'))
      throw new HttpError(400, 'BAD_REQUEST', 'content-type must be application/json');
    try {
      return JSON.parse((await readBody(req, 256 * 1024)).toString('utf8') || 'null') as T;
    } catch {
      throw new HttpError(400, 'BAD_REQUEST', 'body is not valid JSON');
    }
  }
  const tokensSorted = (sort: string, status: string, includeHidden: boolean): TokenWithStats[] => {
    let list = chain.order.map((ta) => chain.withStats(chain.tokens.get(ta) as MockToken));
    if (!includeHidden) list = list.filter((t) => !t.hidden);
    if (status === 'curve') list = list.filter((t) => t.status === 'curve');
    if (status === 'graduated') list = list.filter((t) => t.status === 'graduated');
    const num = (s: string) => Number(s);
    const by: Record<string, (a: TokenWithStats, b: TokenWithStats) => number> = {
      new: (a, b) => b.createdAt - a.createdAt,
      mcap: (a, b) => num(b.stats.mcapQuote) - num(a.stats.mcapQuote),
      volume24h: (a, b) => num(b.stats.volumeQuote.h24) - num(a.stats.volumeQuote.h24),
      change1h: (a, b) => num(b.stats.change.h1) - num(a.stats.change.h1),
      change24h: (a, b) => num(b.stats.change.h24) - num(a.stats.change.h24),
      trending: (a, b) => score(b, 'h1') - score(a, 'h1'),
    };
    return list.sort(by[sort] ?? by.trending);
  };
  // Display-only ordering score (02 §3 trending formula of P06, simplified for the mock).
  const score = (t: TokenWithStats, w: Window) =>
    0.35 * Math.log1p(Number(t.stats.volumeQuote[w])) +
    0.25 * Math.log1p(t.stats.txns[w].buys + t.stats.txns[w].sells) +
    0.25 * Math.log1p(t.stats.makers[w]) +
    (0.15 * Math.min(200, Math.max(-50, Number(t.stats.change[w])))) / 100;

  // ---------------------------------------------------------------- routes
  type Handler = (ctx: {
    req: IncomingMessage;
    res: ServerResponse;
    url: URL;
    params: string[];
  }) => Promise<unknown> | unknown;
  const routes: Array<{ method: string; re: RegExp; handler: Handler }> = [];
  const route = (method: string, pattern: string, handler: Handler) => {
    routes.push({ method, re: new RegExp(`^/v1${pattern.replace(/:\w+/g, '([^/]+)')}$`), handler });
  };

  route('GET', '/status', () => chain.status());
  route('GET', '/search', ({ url }) => {
    // an emoji address (02 §8.1) reads as its account, as in the API
    const typed = (url.searchParams.get('q') ?? '').trim();
    const qs = isEmojiAddress(typed) ? fromEmojiAddress(typed) : typed;
    const ql = qs.toLowerCase().replace(/\.degen$/, '');
    if (!qs) return [] satisfies SearchResult[];
    const out: SearchResult[] = [];
    for (const ta of chain.order) {
      const t = (chain.tokens.get(ta) as MockToken).token;
      if (t.ta === qs || t.symbol.toLowerCase().includes(ql) || t.name.toLowerCase().includes(ql)) {
        out.push({ kind: 'token', id: ta, label: t.symbol, sub: t.name, image: t.image });
      }
    }
    for (const n of chain.names.values())
      if (n.name.includes(ql))
        out.push({ kind: 'name', id: n.name, label: `${n.name}.degen`, sub: n.owner, image: null });
    if (addressKind(qs) === 'account')
      out.push({ kind: 'address', id: qs, label: qs, sub: chain.nameOf(qs), image: null });
    if (chain.txs.has(qs.toUpperCase()))
      out.push({
        kind: 'tx',
        id: qs.toUpperCase(),
        label: qs.toUpperCase(),
        sub: null,
        image: null,
      });
    if (/^\d+$/.test(qs) && chain.blocks.some((b) => b.height === Number(qs)))
      out.push({ kind: 'block', id: qs, label: `Block ${qs}`, sub: null, image: null });
    for (const c of chain.collections.values()) {
      if (c.collection.address === qs || c.collection.name.toLowerCase().includes(ql))
        out.push({
          kind: 'collection',
          id: c.collection.address,
          label: c.collection.name,
          sub: c.collection.symbol,
          image: c.collection.image,
        });
    }
    if (/^\d+$/.test(qs) && chain.pools.has(Number(qs)))
      out.push({ kind: 'pool', id: qs, label: `Pool ${qs}`, sub: null, image: null });
    return out.slice(0, 20);
  });

  // tokens
  route('GET', '/tokens', ({ url }) => {
    const sp = url.searchParams;
    const sort = oneOf(
      sp.get('sort'),
      ['trending', 'new', 'mcap', 'volume24h', 'change1h', 'change24h'] as const,
      'sort',
      'trending',
    );
    const status = oneOf(sp.get('status'), ['curve', 'graduated', 'all'] as const, 'status', 'all');
    const limit = intParam(sp.get('limit'), 'limit', 50, 1, 200);
    return paginate(
      tokensSorted(sort, status, sp.get('includeHidden') === '1'),
      sp.get('cursor'),
      limit,
    ) satisfies Page<TokenWithStats>;
  });
  route('GET', '/tokens/:ta', ({ params }) => chain.withStats(token(params[0] as string)));
  route('GET', '/tokens/:ta/trades', ({ params, url }) => {
    const sp = url.searchParams;
    const limit = intParam(sp.get('limit'), 'limit', 50, 1, 200);
    const side = sp.get('side') ? oneOf(sp.get('side'), ['buy', 'sell'] as const, 'side') : null;
    const trader = sp.get('trader');
    const minQuote = sp.get('minQuote') ? BigInt(sp.get('minQuote') as string) : 0n;
    const list = [...token(params[0] as string).trades]
      .reverse()
      .filter(
        (t) =>
          (!side || t.side === side) &&
          (!trader || t.trader === trader) &&
          BigInt(t.quoteAmount) >= minQuote,
      );
    return paginate(list, sp.get('cursor'), limit);
  });
  route('GET', '/tokens/:ta/candles', ({ params, url }) => {
    const sp = url.searchParams;
    const tf = oneOf(sp.get('tf'), TIMEFRAMES, 'tf');
    const from = sp.get('from')
      ? intParam(sp.get('from'), 'from', 0, 0, Number.MAX_SAFE_INTEGER)
      : undefined;
    const to = sp.get('to')
      ? intParam(sp.get('to'), 'to', 0, 0, Number.MAX_SAFE_INTEGER)
      : undefined;
    return chain.candles(token(params[0] as string), tf, { from, to });
  });
  route('GET', '/tokens/:ta/holders', ({ params, url }) =>
    chain.holders(
      token(params[0] as string),
      intParam(url.searchParams.get('limit'), 'limit', 100, 1, 200),
    ),
  );
  route('GET', '/tokens/:ta/top-traders', ({ params, url }) =>
    chain.topTraders(
      token(params[0] as string),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    ),
  );
  route('GET', '/tokens/:ta/pools', ({ params }) => {
    const denom = token(params[0] as string).token.denom;
    return [...chain.pools.values()]
      .filter((p) => p.denom0 === denom || p.denom1 === denom)
      .map((p) => chain.pool(p.id));
  });
  route('GET', '/tokens/:ta/profile', ({ params }) => token(params[0] as string).profile);
  route('PUT', '/tokens/:ta/profile', async ({ req, params }) => {
    const s = requireSession(req);
    const mt = token(params[0] as string);
    if (mt.token.creator !== s.address)
      throw new HttpError(403, 'FORBIDDEN', 'only the creator can edit the token profile');
    const body = await json<{ banner: string | null; links: TokenProfile['links'] }>(req);
    const links = (Array.isArray(body?.links) ? body.links : [])
      .slice(0, 8)
      .map((l) => ({ label: cleanText(String(l.label ?? ''), 32), url: String(l.url ?? '') }));
    if (links.some((l) => !/^https:\/\/[^\s]+$/.test(l.url)))
      throw new HttpError(400, 'BAD_REQUEST', 'links must be https URLs');
    mt.profile = {
      ta: mt.token.ta as TokenAddress,
      banner: body?.banner ?? null,
      links,
      updatedAt: chain.now(),
      boostScore: mt.profile?.boostScore ?? 0,
    };
    return mt.profile;
  });
  route('GET', '/pulse', ({ url }) => {
    const sp = url.searchParams;
    const col = oneOf(sp.get('col'), PULSE, 'col');
    const minMcap = decParam(sp.get('minMcap'), 'minMcap');
    const maxMcap = decParam(sp.get('maxMcap'), 'maxMcap');
    const minHolders = sp.get('minHolders')
      ? intParam(sp.get('minHolders'), 'minHolders', 0, 0, 1e9)
      : null;
    const maxCreatorPct = decParam(sp.get('maxCreatorPct'), 'maxCreatorPct');
    const hasSocials = sp.get('hasSocials');
    const qs = (sp.get('q') ?? '').toLowerCase();
    const list = chain.order
      .map((ta) => chain.tokens.get(ta) as MockToken)
      .filter((mt) => chain.pulseColumnOf(mt) === col)
      .map((mt) => chain.withStats(mt))
      .filter(
        (t) =>
          (minMcap === null || Number(t.stats.mcapQuote) >= minMcap) &&
          (maxMcap === null || Number(t.stats.mcapQuote) <= maxMcap),
      )
      .filter(
        (t) =>
          (minHolders === null || t.stats.holders >= minHolders) &&
          (maxCreatorPct === null || Number(t.stats.risk.creatorPct) <= maxCreatorPct),
      )
      .filter(
        (t) => hasSocials === null || (hasSocials === '1') === Object.keys(t.socials).length > 0,
      )
      .filter(
        (t) => !qs || t.symbol.toLowerCase().includes(qs) || t.name.toLowerCase().includes(qs),
      );
    const sorted =
      col === 'migrated'
        ? list.sort((a, b) => (b.stats.curve?.graduatedAt ?? 0) - (a.stats.curve?.graduatedAt ?? 0))
        : col === 'stretch'
          ? list.sort(
              (a, b) => (b.stats.curve?.progressBps ?? 0) - (a.stats.curve?.progressBps ?? 0),
            )
          : list.sort((a, b) => b.createdAt - a.createdAt);
    return sorted.slice(0, 100);
  });
  route('GET', '/trending', ({ url }) => {
    const w = oneOf(url.searchParams.get('window'), WINDOWS, 'window', 'h1');
    const limit = intParam(url.searchParams.get('limit'), 'limit', 20, 1, 100);
    return tokensSorted('new', 'all', false)
      .sort((a, b) => score(b, w) - score(a, w))
      .slice(0, limit);
  });

  // pools
  route('GET', '/pools', ({ url }) => {
    const sp = url.searchParams;
    const sort = oneOf(sp.get('sort'), ['tvl', 'volume24h', 'new'] as const, 'sort', 'tvl');
    const list = [...chain.pools.keys()].map((id) => chain.pool(id)).filter((p) => p !== null);
    list.sort((a, b) =>
      sort === 'new'
        ? b.createdAt - a.createdAt
        : sort === 'volume24h'
          ? Number(b.stats.volumeQuote24h) - Number(a.stats.volumeQuote24h)
          : Number(b.stats.tvlQuote) - Number(a.stats.tvlQuote),
    );
    return paginate(list, sp.get('cursor'), intParam(sp.get('limit'), 'limit', 50, 1, 200));
  });
  route('GET', '/pools/:id', ({ params }) => {
    const p = chain.pool(Number(params[0]));
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'pool not found');
    return p;
  });
  route('GET', '/pools/:id/candles', ({ params, url }) => {
    const id = Number(params[0]);
    const tf = oneOf(url.searchParams.get('tf'), TIMEFRAMES, 'tf');
    const mt = [...chain.tokens.values()].find((t) => t.poolId === id);
    if (!chain.pools.has(id)) throw new HttpError(404, 'NOT_FOUND', 'pool not found');
    return mt ? chain.candles({ ...mt, trades: mt.trades.filter((t) => t.poolId === id) }, tf) : [];
  });

  // wallets
  route('GET', '/wallets/:addr/portfolio', ({ params }) =>
    chain.portfolio(account(params[0] as string)),
  );
  route('GET', '/wallets/:addr/activity', ({ params, url }) => {
    const kind = url.searchParams.get('kind');
    const list = (chain.activity.get(account(params[0] as string)) ?? []).filter(
      (a) => !kind || a.kind === kind,
    );
    return paginate(
      list,
      url.searchParams.get('cursor'),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    );
  });
  route('GET', '/wallets/:addr/trades', ({ params, url }) => {
    const addr = account(params[0] as string);
    const ta = url.searchParams.get('ta');
    const list = [...chain.tokens.values()]
      .filter((mt) => !ta || mt.token.ta === ta)
      .flatMap((mt) => mt.trades.filter((t) => t.trader === addr))
      .sort((a, b) => b.ts - a.ts);
    return paginate(
      list,
      url.searchParams.get('cursor'),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    );
  });
  route('GET', '/wallets/:addr/created', ({ params }) => {
    const addr = account(params[0] as string);
    return chain.order
      .map((ta) => chain.tokens.get(ta) as MockToken)
      .filter((mt) => mt.token.creator === addr)
      .map((mt) => chain.withStats(mt));
  });
  route('GET', '/wallets/:addr/nfts', ({ params, url }) => {
    const addr = account(params[0] as string);
    const coll = url.searchParams.get('collection');
    const list: NftItem[] = [...chain.collections.values()]
      .filter((c) => !coll || c.collection.address === coll)
      .flatMap((c) => c.items.filter((i) => i.owner === addr));
    return paginate(
      list,
      url.searchParams.get('cursor'),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    );
  });

  // nft
  const collection = (addr: string) => {
    const c = chain.collections.get(addr);
    if (!c) throw new HttpError(404, 'NOT_FOUND', 'collection not found');
    return c;
  };
  route('GET', '/nft/collections', ({ url }) => {
    const sort = oneOf(
      url.searchParams.get('sort'),
      ['volume24h', 'floor', 'new', 'trending'] as const,
      'sort',
      'volume24h',
    );
    const list = [...chain.collections.values()].map((c) => c.collection).filter((c) => !c.hidden);
    if (sort === 'floor')
      list.sort((a, b) => Number(BigInt(a.stats.floor ?? '0') - BigInt(b.stats.floor ?? '0')));
    else if (sort === 'new') list.reverse();
    else list.sort((a, b) => Number(BigInt(b.stats.volume24h) - BigInt(a.stats.volume24h)));
    return paginate(
      list,
      url.searchParams.get('cursor'),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    );
  });
  route(
    'GET',
    '/nft/collections/:addr',
    ({ params }) => collection(params[0] as string).collection,
  );
  route('GET', '/nft/collections/:addr/items', ({ params, url }) => {
    const sp = url.searchParams;
    const sort = oneOf(
      sp.get('sort'),
      ['price_asc', 'price_desc', 'rarity', 'id', 'recent'] as const,
      'sort',
      'id',
    );
    let traits: Record<string, string[]> = {};
    if (sp.get('traits')) {
      try {
        traits = JSON.parse(sp.get('traits') as string) as Record<string, string[]>;
      } catch {
        throw new HttpError(400, 'BAD_REQUEST', 'traits must be JSON');
      }
    }
    let list = collection(params[0] as string).items.filter(
      (i) => sp.get('listed') !== '1' || i.listing !== null,
    );
    for (const [k, vs] of Object.entries(traits))
      list = list.filter((i) =>
        i.attributes.some((a) => a.trait_type === k && vs.includes(a.value)),
      );
    const price = (i: NftItem) => (i.listing ? BigInt(i.listing.price) : null);
    const cmpPrice = (a: NftItem, b: NftItem, dir: 1 | -1) => {
      const x = price(a);
      const y = price(b);
      if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
      return x === y ? 0 : (x < y ? -1 : 1) * dir;
    };
    list = [...list].sort((a, b) =>
      sort === 'price_asc'
        ? cmpPrice(a, b, 1)
        : sort === 'price_desc'
          ? cmpPrice(a, b, -1)
          : sort === 'rarity'
            ? (a.rarityRank ?? 1e9) - (b.rarityRank ?? 1e9)
            : sort === 'recent'
              ? Number(b.id) - Number(a.id)
              : Number(a.id) - Number(b.id),
    );
    return paginate(list, sp.get('cursor'), intParam(sp.get('limit'), 'limit', 50, 1, 200));
  });
  route('GET', '/nft/collections/:addr/traits', ({ params }) => {
    const c = collection(params[0] as string);
    const map = new Map<string, Map<string, { count: number; floor: bigint | null }>>();
    for (const i of c.items) {
      for (const a of i.attributes) {
        const vals =
          map.get(a.trait_type) ?? new Map<string, { count: number; floor: bigint | null }>();
        const v = vals.get(a.value) ?? { count: 0, floor: null };
        v.count++;
        if (i.listing) {
          const p = BigInt(i.listing.price);
          if (v.floor === null || p < v.floor) v.floor = p;
        }
        vals.set(a.value, v);
        map.set(a.trait_type, vals);
      }
    }
    return [...map.entries()].map(([trait_type, vals]) => ({
      trait_type,
      values: [...vals.entries()].map(([value, v]) => ({
        value,
        count: v.count,
        floor: v.floor === null ? null : v.floor.toString(),
      })),
    }));
  });
  route('GET', '/nft/collections/:addr/activity', ({ params, url }) => {
    const kind = url.searchParams.get('kind');
    const list = collection(params[0] as string).activity.filter((a) => !kind || a.kind === kind);
    return paginate(
      list,
      url.searchParams.get('cursor'),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    );
  });
  route(
    'GET',
    '/nft/collections/:addr/offers',
    ({ params }) => collection(params[0] as string).offers,
  );
  route('GET', '/nft/items/:addr/:id', ({ params }) => {
    const item = collection(params[0] as string).items.find(
      (i) => i.id === decodeURIComponent(params[1] as string),
    );
    if (!item) throw new HttpError(404, 'NOT_FOUND', 'item not found');
    return item;
  });
  route('GET', '/nft/drops', ({ url }) => {
    const state = oneOf(
      url.searchParams.get('state'),
      ['live', 'upcoming', 'ended'] as const,
      'state',
    );
    const now = chain.now();
    return [...chain.collections.values()]
      .map((c) => c.collection)
      .filter((c) => {
        const live =
          c.phases.some((p) => p.start <= now && (p.end === null || p.end > now)) &&
          c.minted < c.maxSupply;
        const upcoming = !live && c.phases.some((p) => p.start > now);
        return state === 'live' ? live : state === 'upcoming' ? upcoming : !live && !upcoming;
      });
  });

  // names
  const nameRecord = (name: string): NameRecord | undefined =>
    chain.names.get(
      decodeURIComponent(name)
        .toLowerCase()
        .replace(/\.degen$/, ''),
    );
  route('GET', '/names/reverse/:addr', ({ params }) => {
    const addr = account(params[0] as string);
    return [...chain.names.values()].find((n) => n.primaryFor === addr) ?? null;
  });
  route('GET', '/names/owner/:addr', ({ params }) => {
    const addr = account(params[0] as string);
    return [...chain.names.values()].filter((n) => n.owner === addr);
  });
  route('GET', '/names/:name', ({ params }) => {
    const r = nameRecord(params[0] as string);
    if (!r) throw new HttpError(404, 'NOT_FOUND', 'name not found');
    return r;
  });

  // explorer
  route('GET', '/blocks', ({ url }) =>
    paginate(
      chain.blocks.map(({ txs: _txs, ...b }) => b),
      url.searchParams.get('cursor'),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    ),
  );
  route('GET', '/blocks/:height', ({ params }) => {
    const b = chain.blocks.find((x) => x.height === Number(params[0]));
    if (!b) throw new HttpError(404, 'NOT_FOUND', 'block not found');
    return b;
  });
  route('GET', '/txs/:hash', ({ params }) => {
    const tx = chain.txs.get((params[0] as string).toUpperCase());
    if (!tx) throw new HttpError(404, 'NOT_FOUND', 'tx not found');
    return tx;
  });
  route('GET', '/txs', ({ url }) => {
    const addr = url.searchParams.get('address');
    const list = [...chain.txs.values()]
      .filter((t) => !addr || t.signer === addr)
      .sort((a, b) => b.height - a.height)
      .map(({ events: _e, rawLog: _r, ...t }) => t);
    return paginate(
      list,
      url.searchParams.get('cursor'),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    );
  });
  route('GET', '/validators', () => chain.validators);

  // social
  const withLike = (c: Comment, me: Address | null): Comment => ({
    ...c,
    likedByMe: me ? (chain.likes.get(c.id)?.has(me) ?? false) : false,
  });
  route('GET', '/comments', ({ req, url }) => {
    const ta = url.searchParams.get('ta');
    const author = url.searchParams.get('author');
    if (!ta && !author) throw new HttpError(400, 'BAD_REQUEST', 'ta or author is required');
    const me = cookieSession(req)?.address ?? null;
    const list = chain.comments
      .filter((c) => (!ta || c.ta === ta) && (!author || c.author === author))
      .map((c) => withLike(c, me));
    return paginate(
      list,
      url.searchParams.get('cursor'),
      intParam(url.searchParams.get('limit'), 'limit', 50, 1, 200),
    );
  });
  route('POST', '/comments', async ({ req }) => {
    const s = requireSession(req);
    const body = await json<{
      ta: string;
      body: string;
      imageUrl?: string | null;
      parentId?: string | null;
    }>(req);
    token(body?.ta ?? '');
    const text = cleanText(String(body.body ?? ''), 500);
    if (!text) throw new HttpError(400, 'BAD_REQUEST', 'comment is empty');
    const last = chain.comments.find((c) => c.author === s.address);
    if (last && chain.now() - last.createdAt < 10_000)
      throw new HttpError(429, 'RATE_LIMITED', 'one comment per 10 seconds');
    if (body.parentId && !chain.comments.some((c) => c.id === body.parentId))
      throw new HttpError(400, 'BAD_REQUEST', 'parent comment not found');
    return chain.addComment({
      ta: body.ta,
      author: s.address,
      body: text,
      imageUrl: body.imageUrl ?? null,
      parentId: body.parentId ?? null,
    });
  });
  route('POST', '/comments/:id/like', ({ req, params }) => {
    const s = requireSession(req);
    const c = chain.comments.find((x) => x.id === params[0]);
    if (!c) throw new HttpError(404, 'NOT_FOUND', 'comment not found');
    const set = chain.likes.get(c.id) ?? new Set<Address>();
    if (!set.has(s.address)) {
      set.add(s.address);
      c.likes++;
    }
    chain.likes.set(c.id, set);
    return withLike(c, s.address);
  });
  route('DELETE', '/comments/:id', ({ req, params, res }) => {
    const s = requireSession(req);
    const idx = chain.comments.findIndex((x) => x.id === params[0]);
    if (idx < 0) throw new HttpError(404, 'NOT_FOUND', 'comment not found');
    if (chain.comments[idx]?.author !== s.address)
      throw new HttpError(403, 'FORBIDDEN', 'only the author can delete a comment');
    chain.comments.splice(idx, 1);
    res.statusCode = 204;
    return undefined;
  });
  route('GET', '/profiles/:addr', ({ params }) => chain.profile(account(params[0] as string)));
  route('PUT', '/profiles/me', async ({ req }) => {
    const s = requireSession(req);
    const body = await json<{
      displayName: string | null;
      bio: string | null;
      avatar: string | null;
    }>(req);
    const u = chain.user(s.address);
    u.profile = {
      displayName: body?.displayName ? cleanText(body.displayName, 32) || null : null,
      bio: body?.bio ? cleanText(body.bio, 280) || null : null,
      avatar: body?.avatar ?? null,
    };
    return chain.profile(s.address);
  });
  route('GET', '/me/watchlist', ({ req }) => chain.user(requireSession(req).address).watchlist);
  route('PUT', '/me/watchlist', async ({ req }) => {
    const u = chain.user(requireSession(req).address);
    const list = await json<TokenAddress[]>(req);
    if (
      !Array.isArray(list) ||
      list.length > 200 ||
      list.some((ta) => addressKind(String(ta)) !== 'ta')
    )
      throw new HttpError(400, 'BAD_REQUEST', 'watchlist must be up to 200 token addresses');
    u.watchlist = [...new Set(list)];
    return u.watchlist;
  });
  route(
    'GET',
    '/me/settings/terminal',
    ({ req }) => chain.user(requireSession(req).address).settings,
  );
  route('PUT', '/me/settings/terminal', async ({ req }) => {
    const u = chain.user(requireSession(req).address);
    const s = await json<TerminalSettings>(req);
    if (!s || !Number.isInteger(s.slippageBps) || s.slippageBps < 0 || s.slippageBps > 5000)
      throw new HttpError(400, 'BAD_REQUEST', 'slippageBps must be 0..5000');
    u.settings = s;
    return u.settings;
  });
  route('GET', '/me/tracked-wallets', ({ req }) => chain.user(requireSession(req).address).tracked);
  route('PUT', '/me/tracked-wallets', async ({ req }) => {
    const u = chain.user(requireSession(req).address);
    const list = await json<TrackedWallet[]>(req);
    if (
      !Array.isArray(list) ||
      list.length > 100 ||
      list.some((w) => addressKind(String(w?.address)) !== 'account')
    )
      throw new HttpError(400, 'BAD_REQUEST', 'tracked wallets must be up to 100 addresses');
    u.tracked = list.map((w) => ({
      address: w.address,
      label: cleanText(String(w.label ?? ''), 24),
      color: /^#[0-9a-fA-F]{6}$/.test(w.color) ? w.color : '#5aa9ff',
    }));
    return u.tracked;
  });
  route('POST', '/media', async ({ req }) => {
    requireSession(req);
    const type = req.headers['content-type'] ?? '';
    if (!type.startsWith('multipart/form-data'))
      throw new HttpError(
        400,
        'BAD_REQUEST',
        'multipart/form-data with a "file" field is required',
      );
    const raw = await readBody(req);
    const form = await new Request('http://mock/media', {
      method: 'POST',
      headers: { 'content-type': type },
      body: new Uint8Array(raw),
    }).formData();
    const file = form.get('file');
    if (!(file instanceof Blob)) throw new HttpError(400, 'BAD_REQUEST', 'field "file" is missing');
    const bytes = Buffer.from(await file.arrayBuffer());
    const info = imageInfo(bytes);
    if (!info)
      throw new HttpError(400, 'BAD_REQUEST', 'only png, jpeg, webp and gif images are accepted');
    if (bytes.length > (info.kind === 'gif' ? 4 : 2) * 1024 * 1024)
      throw new HttpError(400, 'BAD_REQUEST', 'image is too large');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const scale = Math.min(1, 1024 / Math.max(info.width, info.height, 1));
    return {
      sha256,
      url: `https://media.${BRAND.domain}/${sha256}.webp`,
      width: Math.round(info.width * scale),
      height: Math.round(info.height * scale),
    };
  });
  route('POST', '/reports', async ({ req }) => {
    requireSession(req);
    const body = await json<{ kind: string; id: string; reason: string }>(req);
    oneOf(body?.kind ?? null, ['token', 'comment', 'collection', 'profile'] as const, 'kind');
    oneOf(
      body?.reason ?? null,
      ['scam', 'nsfw', 'impersonation', 'spam', 'other'] as const,
      'reason',
    );
    return { ok: true as const };
  });

  // auth (02 §6)
  route('POST', '/auth/nonce', async ({ req }) => {
    const body = await json<{ address: string }>(req);
    const address = account(String(body?.address ?? ''));
    const origin = req.headers.origin;
    const host = origin ? new URL(origin).host : (req.headers.host ?? 'localhost');
    const nonce = randomBytes(12).toString('base64url');
    const message = buildSignInMessage({
      host,
      address,
      nonce,
      issued: new Date(chain.now()).toISOString(),
    });
    nonces.set(nonce, { address, message, exp: chain.now() + NONCE_TTL_MS });
    return { nonce, message };
  });
  route('POST', '/auth/verify', async ({ req, res }) => {
    const body = await json<{
      address: string;
      pubKey: string;
      signatureBase64: string;
      nonce: string;
    }>(req);
    const entry = nonces.get(String(body?.nonce ?? ''));
    nonces.delete(String(body?.nonce ?? ''));
    if (!entry || entry.exp < chain.now() || entry.address !== body.address)
      throw new HttpError(401, 'UNAUTHORIZED', 'nonce is unknown, used or expired');
    if (
      !verifyAdr036({
        address: body.address,
        pubKey: body.pubKey,
        signatureBase64: body.signatureBase64,
        data: entry.message,
      })
    ) {
      throw new HttpError(401, 'UNAUTHORIZED', 'signature does not match');
    }
    const id = randomBytes(24).toString('base64url');
    const session: Session = {
      address: body.address,
      name: chain.nameOf(body.address),
      x: null,
      expiresAt: chain.now() + SESSION_TTL_MS,
    };
    sessions.set(id, session);
    res.setHeader(
      'set-cookie',
      `${SESSION_COOKIE}=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`,
    );
    return session;
  });
  route('GET', '/auth/me', ({ req }) => requireSession(req));
  route('POST', '/auth/logout', ({ req, res }) => {
    const m = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`).exec(req.headers.cookie ?? '');
    if (m) sessions.delete(m[1] as string);
    res.setHeader('set-cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    res.statusCode = 204;
    return undefined;
  });
  route('GET', '/auth/x/start', ({ req }) => {
    requireSession(req);
    throw new HttpError(501, 'INTERNAL', 'X linking is not available in the mock API (P06)');
  });

  // ---------------------------------------------------------------- server
  const server: Server = createServer((req, res) => {
    void handle(req, res);
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = req.headers.origin;
    res.setHeader('x-degen-mock', '1');
    res.setHeader('vary', 'Origin');
    if (origin && ORIGIN_RE.test(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-credentials', 'true');
    }
    const url = new URL(req.url ?? '/', 'http://mock');
    const send = (status: number, body: unknown) => {
      res.statusCode = status;
      if (body === undefined) {
        res.end();
        return;
      }
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === 'OPTIONS') {
        res.setHeader('access-control-allow-methods', 'GET,POST,PUT,DELETE,OPTIONS');
        res.setHeader('access-control-allow-headers', 'content-type');
        res.setHeader('access-control-max-age', '600');
        send(204, undefined);
        return;
      }
      if (req.method !== 'GET' && origin && !ORIGIN_RE.test(origin))
        throw new HttpError(403, 'FORBIDDEN', 'origin is not allowed');
      if (opts.log) console.log(`${req.method} ${url.pathname}${url.search}`);
      const fail = failures.find((f) => url.pathname.startsWith(f.prefix) && f.left > 0);
      if (fail) {
        fail.left--;
        throw new HttpError(
          fail.status,
          fail.status === 429 ? 'RATE_LIMITED' : fail.status >= 500 ? 'INTERNAL' : 'BAD_REQUEST',
          `injected failure for ${url.pathname}`,
        );
      }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        const params = m.slice(1).map((p) => decodeURIComponent(p));
        const body = await r.handler({ req, res, url, params });
        send(
          res.statusCode === 204 ? 204 : 200,
          res.statusCode === 204 ? undefined : (body ?? null),
        );
        return;
      }
      throw new HttpError(404, 'NOT_FOUND', `no route for ${req.method} ${url.pathname}`);
    } catch (e) {
      const err =
        e instanceof HttpError
          ? e
          : new HttpError(500, 'INTERNAL', e instanceof Error ? e.message : 'internal error');
      if (err.status === 429) res.setHeader('retry-after', '1');
      send(err.status, { error: { code: err.code, message: err.message } });
    }
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://mock');
    const origin = req.headers.origin;
    if (url.pathname !== '/v1/ws' || (origin && !ORIGIN_RE.test(origin))) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
  wss.on('connection', (ws: WebSocket) => {
    const state = { subs: new Set<string>(), lastSeen: Date.now() };
    clients.set(ws, state);
    const reply = (msg: WsServerMessage) => ws.send(JSON.stringify(msg));
    ws.on('pong', () => {
      state.lastSeen = Date.now();
    });
    ws.on('message', (raw) => {
      state.lastSeen = Date.now();
      let msg: WsClientMessage;
      try {
        msg = JSON.parse(String(raw)) as WsClientMessage;
      } catch {
        reply({ op: 'error', code: 'BAD_MESSAGE', message: 'message is not JSON' });
        return;
      }
      if (msg.op === 'ping') return reply({ op: 'pong' });
      if (msg.op !== 'sub' && msg.op !== 'unsub')
        return reply({
          op: 'error',
          code: 'BAD_MESSAGE',
          message: 'op must be sub, unsub or ping',
        });
      if (typeof msg.ch !== 'string' || !CHANNEL_RE.test(msg.ch))
        return reply({
          op: 'error',
          code: 'BAD_CHANNEL',
          message: `unknown channel: ${String(msg.ch).slice(0, 120)}`,
        });
      if (msg.op === 'unsub') {
        state.subs.delete(msg.ch);
        return;
      }
      if (!state.subs.has(msg.ch) && state.subs.size >= WS_LIMITS.maxSubscriptions) {
        return reply({
          op: 'error',
          code: 'TOO_MANY_SUBS',
          message: `at most ${WS_LIMITS.maxSubscriptions} subscriptions per connection`,
        });
      }
      state.subs.add(msg.ch);
    });
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
  });

  const pingMs = opts.pingMs ?? WS_LIMITS.serverPingMs;
  const idleMs = opts.idleCloseMs ?? WS_LIMITS.idleCloseMs;
  const keepalive = setInterval(
    () => {
      const now = Date.now();
      for (const [ws, c] of clients) {
        if (now - c.lastSeen > idleMs) ws.close(4000, 'idle');
        else ws.ping();
      }
    },
    Math.min(pingMs, idleMs),
  );
  keepalive.unref();
  const tickMs = opts.tickMs ?? 1000;
  const timer = tickMs > 0 ? setInterval(() => fanOut(chain.tick(candleSubs())), tickMs) : null;
  timer?.unref();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const hostForUrl = addr.family === 'IPv6' ? `[${addr.address}]` : addr.address;

  return {
    url: `http://${hostForUrl}:${addr.port}/v1`,
    wsUrl: `ws://${hostForUrl}:${addr.port}/v1/ws`,
    port: addr.port,
    chain,
    tick: () => fanOut(chain.tick(candleSubs())),
    launch: (creator) => fanOut(chain.launch(creator)),
    publish,
    skipSeq: (ch, count = 1) => {
      seqs.set(ch, (seqs.get(ch) ?? 0) + count);
    },
    includeTx: (hash, height, code = 0) => publish(`tx:${hash}`, { hash, height, code }),
    failNext: (pathPrefix, status, times = 1) => {
      failures.push({
        prefix: pathPrefix.startsWith('/v1') ? pathPrefix : `/v1${pathPrefix}`,
        status,
        left: times,
      });
    },
    dropConnections: () => {
      for (const ws of clients.keys()) ws.terminate();
      clients.clear();
    },
    connections: () => [...clients.values()].map((c) => ({ subs: [...c.subs] })),
    close: async () => {
      if (timer) clearInterval(timer);
      clearInterval(keepalive);
      for (const ws of clients.keys()) ws.terminate();
      clients.clear();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
