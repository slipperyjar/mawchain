/**
 * WS hub (02 §4) on a real listening server: subscribe → publisher frame → client, seq per channel,
 * limits and errors, `tx:` catch-up from the DB, origin check on upgrade, idle close.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { KEYS, publishWs } from '@degen/service-shared';
import { hasIntegrationEnv } from '@degen/service-shared/testing';
import type { WsChannel } from '@degen/types';
import { attachWsHub, type WsHub } from '../../src/ws.ts';
import { setup, teardown, type Ctx } from './helpers.ts';

interface Conn {
  ws: WebSocket;
  frames: unknown[];
  next(
    pred?: (m: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  send(m: unknown): void;
}

describe.skipIf(!hasIntegrationEnv)('WS hub', () => {
  let c: Ctx;
  let hub: WsHub;
  let url: string;

  beforeAll(async () => {
    c = await setup();
    await c.app.listen({ port: 0, host: '127.0.0.1' });
    hub = attachWsHub(c.app.server, c.deps, {
      maxSubscriptions: 3,
      idleCloseMs: 1_500,
      pingMs: 500,
    });
    const addr = c.app.server.address() as { port: number };
    url = `ws://127.0.0.1:${addr.port}/v1/ws`;
  });
  afterAll(async () => {
    await hub?.close();
    await teardown(c);
  });

  const open = (origin?: string) =>
    new Promise<Conn>((resolve, reject) => {
      const ws = new WebSocket(url, origin ? { headers: { origin } } : {});
      const frames: Array<Record<string, unknown>> = [];
      const waiters: Array<{
        pred: (m: Record<string, unknown>) => boolean;
        resolve: (m: Record<string, unknown>) => void;
      }> = [];
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw)) as Record<string, unknown>;
        const i = waiters.findIndex((w) => w.pred(m));
        if (i >= 0) waiters.splice(i, 1)[0]?.resolve(m);
        else frames.push(m);
      });
      ws.on('open', () =>
        resolve({
          ws,
          frames,
          send: (m) => ws.send(JSON.stringify(m)),
          next: (pred = () => true, timeoutMs = 2_000) =>
            new Promise((res, rej) => {
              const i = frames.findIndex(pred);
              if (i >= 0) return res(frames.splice(i, 1)[0] as Record<string, unknown>);
              const t = setTimeout(() => rej(new Error('no frame in time')), timeoutMs);
              waiters.push({ pred, resolve: (m) => (clearTimeout(t), res(m)) });
            }),
        }),
      );
      ws.on('error', reject);
    });

  // The hub answers `sub` at once and sends Redis SUBSCRIBE in the background, so a pong does not
  // prove the subscription is live yet: wait until Redis itself reports the subscriber.
  const redisSubscribed = async (ch: string) => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const [, n] = (await c.redis.pubsub('NUMSUB', KEYS.pubsub(ch))) as [string, number];
      if (Number(n) > 0) return;
      if (Date.now() > deadline) throw new Error(`no Redis subscriber on ${ch}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  it('delivers publisher frames with a per-channel seq in under a second', async () => {
    const a = await open('http://localhost:5174');
    a.send({ op: 'sub', ch: 'blocks' });
    a.send({ op: 'ping' });
    expect(await a.next((m) => m.op === 'pong')).toEqual({ op: 'pong' });
    await redisSubscribed('blocks');
    const t0 = Date.now();
    await publishWs(c.redis, [{ ch: 'blocks' as WsChannel, data: { height: 1 } }]);
    const f1 = await a.next((m) => m.ch === 'blocks');
    expect(Date.now() - t0).toBeLessThan(1_000);
    await publishWs(c.redis, [{ ch: 'blocks' as WsChannel, data: { height: 2 } }]);
    const f2 = await a.next((m) => m.ch === 'blocks');
    expect(f2.seq).toBe((f1.seq as number) + 1);
    expect(f2.data).toEqual({ height: 2 });
    a.send({ op: 'unsub', ch: 'blocks' });
    await new Promise((r) => setTimeout(r, 100));
    await publishWs(c.redis, [{ ch: 'blocks' as WsChannel, data: { height: 3 } }]);
    await expect(a.next((m) => m.ch === 'blocks', 300)).rejects.toThrow();
    a.ws.close();
  });

  it('fans out the publisher bytes as identical text frames to every subscriber (P19)', async () => {
    const raw: Array<{ text: string; binary: boolean }> = [];
    const clients = await Promise.all([open(), open()]);
    for (const k of clients) {
      k.ws.on('message', (data, isBinary) => raw.push({ text: String(data), binary: isBinary }));
      k.send({ op: 'sub', ch: 'blocks' });
      k.send({ op: 'ping' });
      await k.next((m) => m.op === 'pong');
    }
    await redisSubscribed('blocks');
    const data = { height: 7, note: 'Name \u00e9\u00e8 \u2014 \u6f22\u5b57' };
    await publishWs(c.redis, [{ ch: 'blocks' as WsChannel, data }]);
    const [f1, f2] = await Promise.all(clients.map((k) => k.next((m) => m.ch === 'blocks')));
    expect(f1?.data).toEqual(data);
    expect(f2?.data).toEqual(data);
    const frames = raw.filter((r) => r.text.includes('"ch":"blocks"'));
    expect(frames).toHaveLength(2);
    expect(frames.every((f) => !f.binary)).toBe(true);
    expect(frames[0]?.text).toBe(frames[1]?.text);
    for (const k of clients) k.ws.close();
  });

  it('validates messages, channels and the subscription limit', async () => {
    const a = await open();
    a.ws.send('not json');
    expect(await a.next((m) => m.op === 'error')).toMatchObject({ code: 'BAD_MESSAGE' });
    a.send({ op: 'dance' });
    expect(await a.next((m) => m.op === 'error')).toMatchObject({ code: 'BAD_MESSAGE' });
    a.send({ op: 'sub', ch: 'token:not-an-address' });
    expect(await a.next((m) => m.op === 'error')).toMatchObject({ code: 'BAD_CHANNEL' });
    for (const ch of ['status', 'blocks', 'tokens:new']) a.send({ op: 'sub', ch });
    a.send({ op: 'sub', ch: 'pulse:new' });
    expect(await a.next((m) => m.op === 'error')).toMatchObject({ code: 'TOO_MANY_SUBS' });
    expect(hub.channels).toBeGreaterThanOrEqual(3);
    a.ws.close();
  });

  it('tx: answers at once when the tx is already indexed', async () => {
    const [t] = await c.sql<
      Array<{ hash: string; height: number }>
    >`select hash, height from txs limit 1`;
    const a = await open();
    a.send({ op: 'sub', ch: `tx:${t!.hash.toLowerCase()}` });
    const f = await a.next((m) => typeof m.ch === 'string' && (m.ch as string).startsWith('tx:'));
    expect(f).toMatchObject({
      ch: `tx:${t!.hash}`,
      data: { hash: t!.hash, height: t!.height, code: 0 },
    });
    a.ws.close();
  });

  it('refuses foreign origins and closes idle connections', async () => {
    await expect(open('https://evil.example')).rejects.toThrow(/403/);
    const a = await open();
    // the ws client answers pings automatically; stop it so the connection goes silent
    a.ws.pong = () => undefined;
    (
      a.ws as unknown as { _receiver: { removeAllListeners(e: string): void } }
    )._receiver.removeAllListeners('ping');
    const code = await new Promise<number>((r) => a.ws.on('close', (c2) => r(c2)));
    expect([4000, 1006]).toContain(code);
  });
});

describe.skipIf(!hasIntegrationEnv)('WS replica (API_ROLE=ws)', () => {
  let c: Ctx;
  let hub: WsHub;
  let base: string;

  beforeAll(async () => {
    c = await setup({ API_ROLE: 'ws' });
    await c.app.listen({ port: 0, host: '127.0.0.1' });
    hub = attachWsHub(c.app.server, c.deps);
    const addr = c.app.server.address() as { port: number };
    base = `127.0.0.1:${addr.port}`;
  });
  afterAll(async () => {
    await hub?.close();
    await teardown(c);
  });

  it('serves the hub and its probe, and no REST route', async () => {
    expect((await fetch(`http://${base}/healthz`)).status).toBe(200);
    for (const path of ['/v1/status', '/v1/tokens', '/v1/openapi.json', '/v1/auth/me']) {
      const res = await fetch(`http://${base}${path}`);
      expect(res.status, path).toBe(404);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    }
    const ws = new WebSocket(`ws://${base}/v1/ws`);
    const first = await new Promise<Record<string, unknown>>((resolve, reject) => {
      ws.on('open', () => ws.send(JSON.stringify({ op: 'ping' })));
      ws.on('message', (raw) => resolve(JSON.parse(String(raw)) as Record<string, unknown>));
      ws.on('error', reject);
    });
    expect(first).toEqual({ op: 'pong' });
    ws.close();
  });
});
