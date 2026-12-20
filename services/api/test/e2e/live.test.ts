/**
 * Live e2e (P06 §6): localnet + indexer + API running (`make -C chain localnet`, then
 * `pnpm --filter @degen/service-indexer start` and `pnpm --filter @degen/service-api start`).
 * Run: `DEGEN_E2E=1 pnpm --filter @degen/service-api test:e2e`.
 *
 * - The SDK clients (DegenApi, DegenSocket) work against the real API, not the P05 mock.
 * - A curve buy sent through the SDK reaches `trades:{ta}` on the socket within 1 s of its block,
 *   and `tx:{hash}` confirms the transaction (TxManager's socket watcher).
 *
 * Keys are the TEST ONLY mnemonics of chain/scripts/genesis/test-mnemonics.env.
 */
import { WebSocket } from 'ws';
import { describe, expect, it } from 'vitest';
import { DegenApi } from '@degen/sdk/api';
import { DegenClient } from '@degen/sdk/client';
import { Router } from '@degen/sdk/router';
import { denomFromTA } from '@degen/sdk/ta';
import { TxManager } from '@degen/sdk/tx';
import { LocalSigner } from '@degen/sdk/wallet';
import { DegenSocket, type WebSocketCtor } from '@degen/sdk/ws';
import type { Trade } from '@degen/types';

/** Header time of a block (waits for it); test-only direct RPC read. */
async function headerTime(height: number): Promise<number> {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`http://127.0.0.1:26657/block?height=${height}`);
    const body = (await r.json()) as { result?: { block: { header: { time: string } } } };
    if (body.result) return Date.parse(body.result.block.header.time);
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error(`block ${height} did not appear`);
}

const ALICE =
  'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash';

describe.runIf(process.env.DEGEN_E2E === '1')('live API on localnet', () => {
  const api = new DegenApi({ network: 'local' });
  const socket = new DegenSocket({
    network: 'local',
    WebSocket: WebSocket as unknown as WebSocketCtor,
  });
  const client = new DegenClient({ network: 'local' });

  it('serves the SDK client', async () => {
    const status = await api.status();
    expect(status.indexerLagBlocks).toBeLessThan(5);
    expect(status.service?.db).toBe('ok');
    const page = await api.tokens({ status: 'all', sort: 'new' });
    expect(page.items.length).toBeGreaterThan(0);
    const ta = page.items[0]!.ta as string;
    expect((await api.token(ta)).ta).toBe(ta);
    await api.trades(ta);
    await api.candles(ta, { tf: '1m' });
    await api.holders(ta);
    expect((await api.blocks({ limit: 3 })).items).toHaveLength(3);
    expect((await api.validators()).length).toBeGreaterThan(0);
  });

  it('pushes a curve trade to the socket within 1 s of its block', async () => {
    const curve = (await api.tokens({ status: 'curve', sort: 'new' })).items[0];
    expect(curve, 'needs a coin on its curve (run the SDK e2e or smoke-defi first)').toBeDefined();
    const ta = curve!.ta as string;
    const alice = LocalSigner.fromMnemonic(ALICE);
    const tx = new TxManager({
      client,
      signer: alice,
      appId: 'trade',
      pollIntervalMs: 250,
      watcher: socket,
    });
    const got = new Promise<{ trade: Trade; at: number }>((resolve) => {
      const unsub = socket.subscribe(`trades:${ta}`, (trade) => {
        if (trade.trader !== alice.address) return;
        unsub();
        resolve({ trade, at: Date.now() });
      });
    });
    // let the subscription reach the server before the tx lands
    await new Promise((r) => setTimeout(r, 300));
    const router = new Router(client.routerSource());
    const q = await router.quote({
      denomIn: 'udegen',
      denomOut: denomFromTA(ta),
      amount: 1_000_000n,
      side: 'exactIn',
      slippageBps: 500,
      sender: alice.address,
    });
    const res = await tx.send(q.msgs);
    expect(res.code).toBe(0);
    const { trade, at } = await got;
    expect(trade.txHash).toBe(res.txHash);
    // CometBFT BFT time: a header's time is the median precommit time of the PREVIOUS block, so
    // block H is committed at about time(H+1). Commit → socket is measured against that.
    const commitAt = await headerTime(trade.height + 1);
    const lag = at - commitAt;
    process.stdout.write(
      `commit → WS delivery: ${lag} ms (header time → WS: ${at - trade.ts} ms)\n`,
    );
    expect(lag).toBeLessThan(1_000);
    socket.close();
  });
});
