/**
 * WebSocket hub (02 §4) on `/v1/ws`.
 *
 * - Frames are built once by the publisher (Redis Lua: INCR seq + PUBLISH the ready JSON), so every
 *   API instance forwards the same bytes with the same per-channel `seq`; the hub never re-encodes.
 * - One Redis subscriber per instance, ref-counted per channel: SUBSCRIBE on the first client,
 *   UNSUBSCRIBE when the last one leaves.
 * - Limits: 200 subscriptions per connection, 4 KB client messages, server ping every 20 s, close
 *   after 45 s of silence (client messages and pongs count), per-IP connection cap.
 * - Back-pressure: a client whose socket buffer exceeds `maxBufferedBytes` is closed (1013) instead
 *   of buffering without bound; it reconnects and resyncs by `seq` gap → REST.
 * - Throttling of `token:` (≤ 1/s) and `pulse:*` batches happens at the publisher (stats tick).
 * - `tx:{hash}`: when the tx is already indexed at subscribe time the hub answers right away from
 *   the DB, so a tx included before the subscription still confirms.
 */
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { WS_LIMITS, type WsChannel, type WsServerMessage } from '@degen/types';
import { KEYS, parseChannel, type Redis } from '@degen/service-shared';
import type { Deps } from './context.ts';
import { clientIp } from './net.ts';

export interface WsHubOptions {
  path?: string;
  pingMs?: number;
  idleCloseMs?: number;
  maxSubscriptions?: number;
  maxBufferedBytes?: number;
  maxConnectionsPerIp?: number;
}

interface Client {
  ws: WebSocket;
  ip: string;
  subs: Set<WsChannel>;
  lastSeen: number;
}

export interface WsHub {
  readonly clients: number;
  /** Channels with at least one local subscriber. */
  readonly channels: number;
  close(): Promise<void>;
}

const PREFIX = KEYS.pubsub('');

export function attachWsHub(server: Server, d: Deps, opts: WsHubOptions = {}): WsHub {
  const path = opts.path ?? '/v1/ws';
  const pingMs = opts.pingMs ?? WS_LIMITS.serverPingMs;
  const idleMs = opts.idleCloseMs ?? WS_LIMITS.idleCloseMs;
  const maxSubs = opts.maxSubscriptions ?? WS_LIMITS.maxSubscriptions;
  const maxBuffered = opts.maxBufferedBytes ?? 4 * 1024 * 1024;
  const maxPerIp = opts.maxConnectionsPerIp ?? 50;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false,
    clientTracking: false,
  });
  const clients = new Set<Client>();
  const perIp = new Map<string, number>();
  const byChannel = new Map<WsChannel, Set<Client>>();
  const sub: Redis = d.redis.duplicate({ connectionName: 'api-ws-sub' });
  let sentThisSecond = 0;

  sub.on('error', (err) => d.log.warn({ err: err.message }, 'ws redis subscriber error'));
  // Buffers end to end: the publisher's UTF-8 bytes go to every socket as one text frame payload,
  // with no decode from Redis and no encode per client (P19 load: the fan-out is the hot path).
  sub.on('messageBuffer', (key: Buffer, frame: Buffer) => {
    const set = byChannel.get(key.toString('utf8').slice(PREFIX.length) as WsChannel);
    if (!set) return;
    let sent = 0;
    for (const c of set) if (send(c, frame)) sent++;
    if (sent > 0) d.metrics.wsMessages.inc(sent);
  });

  /** Sends one text frame; false when the client is gone or was dropped as a slow consumer. */
  function send(c: Client, frame: Buffer | string): boolean {
    if (c.ws.readyState !== c.ws.OPEN) return false;
    if (c.ws.bufferedAmount > maxBuffered) {
      d.metrics.wsDropped.inc();
      c.ws.close(1013, 'slow consumer');
      drop(c);
      return false;
    }
    c.ws.send(frame, { binary: false });
    sentThisSecond++;
    return true;
  }
  /** A frame for one client (replies, `tx:` catch-up), counted like the fan-out. */
  function sendOne(c: Client, frame: string): void {
    if (send(c, frame)) d.metrics.wsMessages.inc();
  }
  const reply = (c: Client, msg: WsServerMessage) => sendOne(c, JSON.stringify(msg));

  function subscribe(c: Client, chn: WsChannel): void {
    c.subs.add(chn);
    let set = byChannel.get(chn);
    if (!set) {
      set = new Set();
      byChannel.set(chn, set);
      void sub
        .subscribe(KEYS.pubsub(chn))
        .catch((err: Error) => d.log.warn({ err: err.message, ch: chn }, 'subscribe failed'));
    }
    set.add(c);
  }
  function unsubscribe(c: Client, chn: WsChannel): void {
    c.subs.delete(chn);
    const set = byChannel.get(chn);
    if (!set) return;
    set.delete(c);
    if (set.size === 0) {
      byChannel.delete(chn);
      void sub.unsubscribe(KEYS.pubsub(chn)).catch(() => undefined);
    }
  }
  function drop(c: Client): void {
    if (!clients.delete(c)) return;
    for (const chn of [...c.subs]) unsubscribe(c, chn);
    const n = (perIp.get(c.ip) ?? 1) - 1;
    if (n <= 0) perIp.delete(c.ip);
    else perIp.set(c.ip, n);
    d.metrics.wsClients.set(clients.size);
  }

  /** `tx:` catch-up: answer from the DB when the tx is already indexed. */
  async function txCatchUp(c: Client, chn: WsChannel): Promise<void> {
    const hash = chn.slice(3);
    const [t] = await d.sql<
      Array<{ height: number; code: number }>
    >`select height, code from txs where hash = ${hash}`;
    if (!t || !c.subs.has(chn)) return;
    const seq = Number((await d.redis.get(KEYS.seq(chn))) ?? 0);
    sendOne(
      c,
      JSON.stringify({
        ch: chn,
        seq,
        ts: Date.now(),
        data: { hash, height: t.height, code: t.code },
      }),
    );
  }

  function onMessage(c: Client, raw: RawData, isBinary: boolean): void {
    c.lastSeen = Date.now();
    let msg: { op?: unknown; ch?: unknown };
    try {
      if (isBinary) throw new Error('binary');
      msg = JSON.parse(raw.toString()) as typeof msg;
      if (!msg || typeof msg !== 'object') throw new Error('shape');
    } catch {
      reply(c, { op: 'error', code: 'BAD_MESSAGE', message: 'message must be a JSON object' });
      return;
    }
    if (msg.op === 'ping') return reply(c, { op: 'pong' });
    if (msg.op !== 'sub' && msg.op !== 'unsub')
      return reply(c, {
        op: 'error',
        code: 'BAD_MESSAGE',
        message: 'op must be sub, unsub or ping',
      });
    const chn = parseChannel(msg.ch);
    if (!chn)
      return reply(c, {
        op: 'error',
        code: 'BAD_CHANNEL',
        message: `unknown channel: ${String(msg.ch).slice(0, 120)}`,
      });
    if (msg.op === 'unsub') return unsubscribe(c, chn);
    if (c.subs.has(chn)) return;
    if (c.subs.size >= maxSubs)
      return reply(c, {
        op: 'error',
        code: 'TOO_MANY_SUBS',
        message: `at most ${maxSubs} subscriptions per connection`,
      });
    subscribe(c, chn);
    if (chn.startsWith('tx:')) void txCatchUp(c, chn).catch(() => undefined);
  }

  function onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== path) return; // other upgrade handlers may own it
    const origin = req.headers.origin;
    const ip = clientIp(req, d.env.proxyHops);
    const deny = (status: number, text: string) => {
      socket.write(`HTTP/1.1 ${status} ${text}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
      socket.destroy();
    };
    if (origin !== undefined && !d.isAllowedOrigin(origin)) return deny(403, 'Forbidden');
    if ((perIp.get(ip) ?? 0) >= maxPerIp) return deny(429, 'Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c: Client = { ws, ip, subs: new Set(), lastSeen: Date.now() };
      clients.add(c);
      perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
      d.metrics.wsClients.set(clients.size);
      ws.on('message', (raw, isBinary) => onMessage(c, raw, isBinary));
      ws.on('pong', () => {
        c.lastSeen = Date.now();
      });
      ws.on('close', () => drop(c));
      ws.on('error', () => drop(c));
    });
  }
  server.on('upgrade', onUpgrade);

  const keepalive = setInterval(
    () => {
      const now = Date.now();
      for (const c of clients) {
        if (now - c.lastSeen > idleMs) {
          c.ws.close(4000, 'idle');
          drop(c);
        } else if (c.ws.readyState === c.ws.OPEN) c.ws.ping();
      }
    },
    Math.min(pingMs, idleMs),
  );
  keepalive.unref();
  const rate = setInterval(() => {
    d.metrics.wsMsgsPerSec.set(sentThisSecond);
    sentThisSecond = 0;
  }, 1000);
  rate.unref();

  return {
    get clients() {
      return clients.size;
    },
    get channels() {
      return byChannel.size;
    },
    async close() {
      server.off('upgrade', onUpgrade);
      clearInterval(keepalive);
      clearInterval(rate);
      for (const c of [...clients]) {
        c.ws.close(1001, 'server shutting down');
        drop(c);
      }
      wss.close();
      await sub.quit().catch(() => undefined);
    },
  };
}
