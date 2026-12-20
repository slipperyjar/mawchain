/**
 * Real txs of the P06 indexer fixtures (recorded from a localnet run): raw bytes per block plus the
 * DeliverTx results. Scan tests decode and render exactly what the chain produced.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeTxBytes, fromBase64, type RawTxView } from '@degen/sdk';

export interface FixtureTx {
  height: number;
  time: number;
  index: number;
  base64: string;
  view: RawTxView;
  code: number;
  codespace: string;
  gasUsed: number;
  gasWanted: number;
  events: Array<{ type: string; attributes: Array<{ key: string; value: string }> }>;
}

export interface FixtureBlock {
  height: number;
  time: number;
  hash: string;
  proposer: string;
  txs: FixtureTx[];
}

interface RawFixture {
  blocks: Array<{
    block: {
      block_id: { hash: string };
      block: {
        header: { height: string; time: string; proposer_address: string };
        data: { txs: string[] | null };
      };
    };
    results: {
      txs_results: Array<{
        code: number;
        codespace: string;
        gas_used: string;
        gas_wanted: string;
        events: FixtureTx['events'];
      }> | null;
    };
  }>;
}

// vitest runs from apps/scan (its config root).
const FIXTURES = resolve(process.cwd(), '../../services/indexer/test/fixtures');

function load(name: string): FixtureBlock[] {
  const raw = JSON.parse(
    gunzipSync(readFileSync(resolve(FIXTURES, `${name}.json.gz`))).toString(),
  ) as RawFixture;
  return raw.blocks.map((b) => {
    const h = b.block.block.header;
    const time = Date.parse(h.time);
    const txs = (b.block.block.data.txs ?? []).map((base64, index) => {
      const r = b.results.txs_results?.[index];
      return {
        height: Number(h.height),
        time,
        index,
        base64,
        view: decodeTxBytes(fromBase64(base64)),
        code: r?.code ?? 0,
        codespace: r?.codespace ?? '',
        gasUsed: Number(r?.gas_used ?? 0),
        gasWanted: Number(r?.gas_wanted ?? 0),
        events: r?.events ?? [],
      };
    });
    return {
      height: Number(h.height),
      time,
      hash: b.block.block_id.hash,
      proposer: h.proposer_address,
      txs,
    };
  });
}

let cache: FixtureBlock[] | null = null;

/** Blocks of both P06 fixtures (`e2e`, `nft-names`). */
export function fixtureBlocks(): FixtureBlock[] {
  cache ??= [...load('e2e'), ...load('nft-names')];
  return cache;
}

export function fixtureTxs(): FixtureTx[] {
  return fixtureBlocks().flatMap((b) => b.txs);
}
