import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Trade, WsChannel } from '@degen/types';
import { DegenSocket, type GapInfo } from '../src/ws.ts';
import { startMockServer, type MockServer } from './mock-server.ts';

let mock: MockServer;
const sockets: DegenSocket[] = [];
const open = (opts: { batchMs?: number; onError?: (e: { code: string }) => void } = {}) => {
  const s = new DegenSocket({ url: mock.wsUrl, lingerMs: 50, ...opts });
  sockets.push(s);
  return s;
};
async function until(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const subsOnServer = () => mock.connections().flatMap((c) => c.subs);

beforeAll(async () => {
  mock = await startMockServer({ tickMs: 0, seed: 3 });
});
afterEach(async () => {
  while (sockets.length) sockets.pop()!.close();
  // Wait for the server to drop closed connections so the next test sees only its own subscriptions.
  await until(() => mock.connections().length === 0);
});
afterAll(async () => {
  await mock.close();
});

const someTrade = (): Trade =>
  [...mock.chain.tokens.values()].find((t) => t.trades.length > 0)!.trades[0]!;

describe('DegenSocket against the mock server (02 §4)', () => {
  it('subscribes, receives typed data with seq, and shares one server subscription per channel', async () => {
    const ws = open();
    const trade = someTrade();
    const ch: WsChannel = `trades:${trade.ta}`;
    const a: Trade[] = [];
    const b: number[] = [];
    const offA = ws.subscribe(ch, (t) => a.push(t));
    const offB = ws.subscribe(ch, (_t, meta) => b.push(meta.seq));
    await until(() => subsOnServer().includes(ch));
    expect(subsOnServer().filter((s) => s === ch)).toHaveLength(1);
    mock.publish(ch, trade);
    mock.publish(ch, trade);
    await until(() => a.length === 2 && b.length === 2);
    expect(a[0]).toEqual(trade);
    expect(b[1]).toBe(b[0]! + 1);
    offA();
    expect(subsOnServer()).toContain(ch);
    offB();
    await until(() => !subsOnServer().includes(ch));
  });

  it('delivers the market ticks of the mock (blocks, status, trades)', async () => {
    const ws = open();
    const heights: number[] = [];
    ws.subscribe('blocks', (b) => heights.push(b.height));
    let statuses = 0;
    ws.subscribe('status', () => statuses++);
    await until(() => subsOnServer().includes('blocks') && subsOnServer().includes('status'));
    mock.tick();
    mock.tick();
    await until(() => heights.length === 2 && statuses === 2);
    expect(heights[1]).toBe(heights[0]! + 1);
  });

  it('reports a seq gap so the caller can refetch over REST', async () => {
    const ws = open();
    const gaps: GapInfo[] = [];
    const seen: number[] = [];
    ws.subscribe('blocks', (_b, m) => seen.push(m.seq), { onGap: (g) => gaps.push(g) });
    await until(() => subsOnServer().includes('blocks'));
    mock.tick();
    await until(() => seen.length === 1);
    mock.skipSeq('blocks', 2);
    mock.tick();
    await until(() => seen.length === 2);
    expect(gaps).toEqual([{ ch: 'blocks', from: seen[0]! + 1, to: seen[0]! + 2, reset: false }]);
  });

  it('reconnects with backoff and restores every subscription', async () => {
    const ws = open();
    const statuses: string[] = [];
    ws.onStatus((s) => statuses.push(s));
    const heights: number[] = [];
    ws.subscribe('blocks', (b) => heights.push(b.height));
    ws.subscribe('tokens:new', () => undefined);
    await until(() => ws.status === 'open' && subsOnServer().length === 2);
    mock.dropConnections();
    await until(() => statuses.includes('reconnecting'));
    await until(() => ws.status === 'open' && subsOnServer().length === 2, 5000);
    expect(subsOnServer().sort()).toEqual(['blocks', 'tokens:new']);
    mock.tick();
    await until(() => heights.length === 1);
  });

  it('batches delivery when batchMs is set, preserving order', async () => {
    const ws = open({ batchMs: 120 });
    const seqs: number[] = [];
    ws.subscribe('blocks', (_b, m) => seqs.push(m.seq));
    await until(() => subsOnServer().includes('blocks'));
    mock.tick();
    mock.tick();
    mock.tick();
    await new Promise((r) => setTimeout(r, 40));
    expect(seqs).toHaveLength(0);
    await until(() => seqs.length === 3);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
  });

  it('confirms a tx through tx:{hash} (TxWatcher)', async () => {
    const ws = open();
    const hash = 'ab'.repeat(32);
    const wait = ws.waitTx(hash, 2000);
    await until(() => subsOnServer().includes(`tx:${hash.toUpperCase()}`));
    mock.includeTx(hash.toUpperCase(), 777, 0);
    await expect(wait).resolves.toEqual({ height: 777, code: 0 });
    await expect(ws.waitTx('cd'.repeat(32), 50)).resolves.toBeNull();
  });

  it('surfaces server errors and enforces the 200-channel limit locally', async () => {
    const errors: string[] = [];
    const ws = open({ onError: (e) => errors.push(e.code) });
    ws.subscribe('pool:abc' as WsChannel, () => undefined);
    await until(() => errors.includes('BAD_CHANNEL'));
    const ws2 = open();
    for (let i = 1; i <= 200; i++) ws2.subscribe(`pool:${i}`, () => undefined);
    expect(() => ws2.subscribe('pool:201', () => undefined)).toThrow(/200/);
    await until(
      () => subsOnServer().filter((s) => s.startsWith('pool:') && s !== 'pool:abc').length === 200,
    );
  });
});
