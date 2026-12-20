/**
 * Connection health for `/healthz` and `/v1/status` → `service` (P06 §5): missing optional env
 * (names only), Postgres, Redis and chain RPC reachability, indexer lag. Cached for 2 s.
 * The lag uses the node's own latest height (RPC `status`), so a stopped indexer shows a growing
 * lag even though its last Redis heights are frozen.
 */
import { KEYS, type ServiceHealthLike } from './health-types.ts';
import type { Deps } from './context.ts';

let cached: { at: number; value: ServiceHealthLike } | null = null;

async function probe(fn: () => Promise<unknown>, timeoutMs = 1_500): Promise<'ok' | 'down'> {
  let t: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      fn(),
      new Promise((_, rej) => (t = setTimeout(() => rej(new Error('timeout')), timeoutMs))),
    ]);
    return 'ok';
  } catch {
    return 'down';
  } finally {
    if (t) clearTimeout(t);
  }
}

export async function health(d: Deps, now = Date.now()): Promise<ServiceHealthLike> {
  if (cached && now - cached.at < 2_000) return cached.value;
  let nodeHeight = 0;
  const [db, redis, rpc] = await Promise.all([
    probe(() => d.sql`select 1`),
    probe(() => d.redis.ping()),
    probe(async () => {
      const r = await d.fetch(`${d.env.rpcUrl}/status`, { signal: AbortSignal.timeout(1_500) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = (await r.json()) as {
        result?: { sync_info?: { latest_block_height?: string } };
      };
      nodeHeight = Number(body.result?.sync_info?.latest_block_height ?? 0);
    }),
  ]);
  let indexerHeight = 0;
  let chainHeight = 0;
  if (redis === 'ok') {
    const [ih, chh] = await d.redis.mget(KEYS.indexerHeight, KEYS.chainHeight);
    indexerHeight = Number(ih ?? 0);
    chainHeight = Number(chh ?? 0);
  }
  chainHeight = Math.max(chainHeight, Number.isFinite(nodeHeight) ? nodeHeight : 0);
  const value: ServiceHealthLike = {
    missingEnv: d.env.missing,
    db,
    redis,
    rpc,
    indexerHeight,
    indexerLagBlocks: Math.max(0, chainHeight - indexerHeight),
  };
  cached = { at: now, value };
  return value;
}

export function resetHealthCache(): void {
  cached = null;
}
