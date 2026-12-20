/**
 * Bridge activity (P14): synthetic blocks through the real processor. A deposit minted inside a
 * transaction (threshold vote) and one minted by the x/bridge end blocker (queued behind the daily
 * limit) both give the recipient a `bridge_in` row with the amount and the origin network; a
 * withdrawal gives the signer a `bridge_out` row.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, hasIntegrationEnv } from '@degen/service-shared/testing';
import type { Sql } from '@degen/service-shared';
import { toBech32 } from '@degen/sdk/address';
import { bridgeTA } from '@degen/sdk/ta';
import * as msgs from '@degen/sdk/msgs';
import { encodeValue } from '@degen/sdk/registry';
import type { Ev, ParsedBlock, ParsedMsg, ParsedTx } from '../../src/block.ts';
import { BlockProcessor } from '../../src/processor.ts';
import { Caches } from '../../src/state.ts';

const USDC = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const addr = (byte: number) => toBech32(new Uint8Array(20).fill(byte));
const ta = bridgeTA('evm-local', USDC);
const denom = `t/${ta}`;
const alice = addr(1);
const bob = addr(2);
const relayer = addr(3);
const moduleAcc = addr(9);

const encoded = (m: { typeUrl: string; value: unknown }): ParsedMsg => ({
  typeUrl: m.typeUrl,
  value: encodeValue(m as Parameters<typeof encodeValue>[0]),
});
const voteMsg = encoded(
  msgs.bridge.submitInbound({
    attester: relayer,
    chain: 'evm-local',
    originTxId: `0x${'aa'.repeat(32)}`,
    eventIndex: 0,
    originAsset: USDC,
    amount: 25_000_000n,
    recipient: alice,
    depositNonce: 1n,
  }),
);
const outMsg = encoded(
  msgs.bridge.out({
    sender: alice,
    ta,
    amount: 5_000_000n,
    destChain: 'evm-local',
    destAddress: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  }),
);

/** Typed event attributes are JSON-encoded values (as CometBFT carries them). */
function ev(
  type: string,
  attrs: Record<string, unknown>,
  index: number,
  msgIndex: number | null,
): Ev {
  const raw: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs))
    raw[k] = type.startsWith('degen.') ? JSON.stringify(v) : String(v);
  if (msgIndex !== null) raw.msg_index = String(msgIndex);
  return { type, attrs: raw, index, msgIndex };
}

function minted(
  recipient: string,
  amount: string,
  origin: string,
  index: number,
  msgIndex: number | null,
) {
  return ev(
    'degen.bridge.v1.EventInboundMinted',
    {
      chain: 'evm-local',
      origin_tx_id: origin,
      event_index: 0,
      ta,
      denom,
      amount,
      recipient,
      deposit_nonce: '1',
      origin_asset: USDC,
      votes: 2,
      threshold: 2,
    },
    index,
    msgIndex,
  );
}

function tx(idx: number, signer: string, msg: ParsedMsg, events: Ev[], memo = ''): ParsedTx {
  return {
    hash: `${'AB'.repeat(31)}${String(idx).padStart(2, '0')}`,
    idx,
    code: 0,
    codespace: '',
    log: '',
    gasUsed: 100_000,
    gasWanted: 200_000,
    memo,
    fee: 0n,
    signer,
    msgs: [msg],
    events,
  };
}

function block(height: number, txs: ParsedTx[], finalize: Ev[]): ParsedBlock {
  return {
    height,
    hash: 'CD'.repeat(32),
    time: new Date(Date.UTC(2026, 11, 14, 12, 0, height)),
    chainId: 'degen-local-1',
    proposer: 'EF'.repeat(20),
    txs,
    finalize,
    signers: [],
    gasUsed: 0,
    gasWanted: 0,
  };
}

interface Row {
  address: string;
  id: string;
  height: number;
  tx_index: number;
  tx_hash: string;
  kind: string;
  summary: string;
  amounts: Array<{ denom: string; amount: string; dir: string }>;
  app: string | null;
}

describe.skipIf(!hasIntegrationEnv)('bridge activity', () => {
  let sql: Sql;

  beforeAll(async () => {
    process.env.DEGEN_ENV = 'local';
    sql = await freshDb('indexer');
    const p = new BlockProcessor(sql, new Caches());
    // Height 1: the asset registration creates the wrapped token (end blocker of governance).
    await p.process(
      block(
        1,
        [],
        [
          ev(
            'degen.token.v1.EventTokenCreated',
            {
              ta,
              denom,
              symbol: 'USDC',
              name: 'Test USDC (local EVM)',
              decimals: 6,
              creator: '',
              origin: 'ORIGIN_BRIDGE',
              origin_chain: 'evm-local',
              origin_address: USDC,
              total_supply: '0',
              metadata: {},
            },
            0,
            null,
          ),
        ],
      ),
      { backfill: false },
    );
    // Height 2: the threshold vote mints to alice inside the relayer's transaction.
    await p.process(
      block(
        2,
        [
          tx(0, relayer, voteMsg, [
            ev('coin_received', { receiver: alice, amount: `25000000${denom}` }, 0, 0),
            minted(alice, '25000000', '0xaa', 1, 0),
          ]),
        ],
        [],
      ),
      { backfill: false },
    );
    // Height 3: a queued deposit is minted to bob by the end blocker, after alice withdraws.
    await p.process(
      block(
        3,
        [
          tx(
            0,
            alice,
            outMsg,
            [
              ev('coin_spent', { spender: alice, amount: `5000000${denom}` }, 0, 0),
              ev('coin_received', { receiver: moduleAcc, amount: `5000000${denom}` }, 1, 0),
            ],
            'degen:app=bridge;v=1',
          ),
        ],
        [
          ev('coin_received', { receiver: bob, amount: `7500000${denom}` }, 0, null),
          minted(bob, '7500000', '0xbb', 1, null),
        ],
      ),
      { backfill: false },
    );
  });
  afterAll(async () => {
    await sql?.end();
  });

  it('records bridge_in for in-tx and end-blocker mints, bridge_out for withdrawals', async () => {
    const rows = await sql<
      Row[]
    >`select address, id, height, tx_index, tx_hash, kind, summary, amounts, app from activity
        where kind in ('bridge_in', 'bridge_out') order by height, tx_index, id`;
    expect(rows.map((r) => [r.address, r.kind, r.height])).toEqual([
      [alice, 'bridge_in', 2],
      [alice, 'bridge_out', 3],
      [bob, 'bridge_in', 3],
    ]);
    const [inTx, out, queued] = [...rows] as [Row, Row, Row];
    expect(inTx.summary).toBe('Bridged 25 USDC in from Local EVM');
    expect(inTx.amounts).toEqual([{ denom, amount: '25000000', dir: 'in' }]);
    expect(inTx.tx_hash).not.toBe('');
    expect(out.app).toBe('bridge');
    expect(out.amounts).toContainEqual({ denom, amount: '5000000', dir: 'out' });
    // End-blocker rows have no transaction and sort after the block's transactions.
    expect(queued.summary).toBe('Bridged 7.5 USDC in from Local EVM');
    expect(queued.amounts).toEqual([{ denom, amount: '7500000', dir: 'in' }]);
    expect(queued.tx_hash).toBe('');
    expect(queued.tx_index).toBe(1);
    expect(queued.id).toBe('3:1:0');
  });
});
