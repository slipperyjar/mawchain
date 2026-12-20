/**
 * Block fixtures (recorded by scripts/record-fixtures.ts): replays a recorded localnet into a
 * database exactly like the live ingester (genesis → blocks → stats tick), without a chain.
 * Used by the pipeline snapshot test and by the API contract tests.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createLogger, loadIndexerEnv, type Redis, type Sql } from '@degen/service-shared';
import { parseBlock } from './block.ts';
import { Ingester } from './ingest.ts';
import { createIndexerMetrics } from './metrics.ts';
import type { CometRpc, RpcBlock, RpcBlockResults, RpcStatus } from './rpc.ts';
import { StatsWorker } from './stats.ts';

export interface BlockFixture {
  recordedAt: string;
  chainId: string;
  from: number;
  to: number;
  status: RpcStatus;
  genesis: Record<string, unknown>;
  blocks: Array<{ block: RpcBlock; results: RpcBlockResults }>;
}

export const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');

export async function readFixture(name: string): Promise<BlockFixture> {
  return JSON.parse(
    gunzipSync(await readFile(join(FIXTURES_DIR, `${name}.json.gz`))).toString('utf8'),
  ) as BlockFixture;
}

/** An RPC that answers from the fixture (status says the chain is at the last recorded block). */
export function fixtureRpc(f: BlockFixture): CometRpc {
  const by = new Map(f.blocks.map((b) => [Number(b.block.block.header.height), b]));
  const status: RpcStatus = {
    ...f.status,
    sync_info: {
      ...f.status.sync_info,
      latest_block_height: String(f.to),
      earliest_block_height: String(f.from),
    },
  };
  const get = (h: number) => {
    const b = by.get(h);
    if (!b) throw new Error(`fixture has no block ${h}`);
    return b;
  };
  return {
    status: async () => status,
    genesis: async () => f.genesis,
    block: async (h: number) => get(h).block,
    blockResults: async (h: number) => get(h).results,
  } as unknown as CometRpc;
}

export interface ReplayResult {
  /** Time of the last block + 1 s: the `now` the stats were computed for. */
  now: number;
  height: number;
  blocks: number;
}

/** Genesis + every recorded block + one stats tick, into an empty (migrated) database. */
export async function replayFixture(
  sql: Sql,
  redis: Redis,
  f: BlockFixture,
): Promise<ReplayResult> {
  const env = loadIndexerEnv({ DATABASE_URL: 'fixture', REDIS_URL: 'fixture' });
  if (env.chainId !== f.chainId)
    throw new Error(`fixture is from ${f.chainId}, config says ${env.chainId} (set DEGEN_ENV)`);
  const log = createLogger('fixture', process.env.LOG_LEVEL ?? 'warn');
  const metrics = createIndexerMetrics();
  const ingester = new Ingester({ sql, redis, rpc: fixtureRpc(f), env, log, metrics });
  const start = await ingester.init();
  let height = start;
  for (const b of f.blocks) {
    const block = parseBlock(b.block, b.results);
    if (block.height <= start) continue;
    const out = await ingester.processor.process(block, { backfill: true });
    await ingester.afterCommit(block, out, true);
    height = block.height;
  }
  const last = f.blocks[f.blocks.length - 1];
  const now = (last ? Date.parse(last.block.block.header.time) : Date.now()) + 1_000;
  const stats = new StatsWorker({ sql, redis, log, metrics, intervalMs: 1_000 });
  await stats.tick(now);
  return { now, height, blocks: f.blocks.length };
}
