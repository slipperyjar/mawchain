import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '@degen/service-shared';
import { Store } from '../src/db.ts';
import { freshBridgeDb, hasIntegrationEnv } from './helpers.ts';

describe.skipIf(!hasIntegrationEnv)('bridge schema (Postgres)', () => {
  let sql: Sql;
  beforeAll(async () => {
    sql = await freshBridgeDb();
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it('keeps cursors per attester', async () => {
    const a = new Store(sql, 'maw1a');
    const b = new Store(sql, 'maw1b');
    await a.setCursor('evm:deposits', '10');
    await a.setCursor('evm:deposits', '12');
    await b.setCursor('evm:deposits', '3');
    expect(await a.cursor('evm:deposits')).toBe('12');
    expect(await b.cursor('evm:deposits')).toBe('3');
    expect(await a.cursor('missing')).toBeNull();
  });

  it('stores exact amounts of refused deposits and counts attempts', async () => {
    const s = new Store(sql, 'maw1a');
    const r = {
      chain: 'evm',
      originTxId: '0xabc',
      eventIndex: 1,
      originAsset: '0x0',
      amount: 123456789012345678901234567890n,
      recipient: 'maw1x',
      depositNonce: 18446744073709551615n,
      reason: 'ErrUnknownAsset',
    };
    await s.reject(r);
    await s.reject({ ...r, reason: 'ErrAmountTooSmall' });
    const rows = await s.rejections();
    expect(rows).toEqual([{ ...r, reason: 'ErrAmountTooSmall' }]);
    expect(await s.rejectionCount()).toBe(1);
    await s.clearRejection('evm', '0xabc', 1);
    expect(await s.rejectionCount()).toBe(0);
  });

  it('tracks relay attempts and completion', async () => {
    const s = new Store(sql, 'maw1a');
    const later = new Date(Date.now() + 60_000);
    await s.relayFailed(7n, 'evm', 'rpc down', later);
    await s.relayFailed(7n, 'evm', 'rpc down again', later);
    expect(await s.relay(7n)).toMatchObject({ attempts: 2, done: false });
    await s.relayDone(7n, 'evm', '0xtx');
    expect(await s.relay(7n)).toMatchObject({ attempts: 2, done: true });
    await s.recordReconcile({
      chain: 'evm',
      originAsset: '0x0',
      ta: 'ta',
      supply: 1n,
      locked: 2n,
      ok: true,
      paused: false,
    });
    const [row] = await sql<
      { supply: string; locked: string }[]
    >`select supply::text, locked::text from bridge.reconciliations`;
    expect(row).toEqual({ supply: '1', locked: '2' });
  });
});
