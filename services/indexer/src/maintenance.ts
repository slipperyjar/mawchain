/**
 * Hourly maintenance (one instance via a Redis lock): drops `events_raw` partitions whose blocks
 * are all older than the retention (P06 §2: 30 days) and expired sign-in nonces.
 */
import { tryLock, type Logger, type Redis, type Sql } from '@degen/service-shared';

export const EVENTS_RETENTION_DAYS = 30;
const SPAN = 100_000;

/** Names of events_raw partitions that end at or below `cutoffHeight`. */
export function partitionsToDrop(names: string[], cutoffHeight: number): string[] {
  return names.filter((n) => {
    const m = /^events_raw_(\d+)$/.exec(n);
    return m !== null && Number(m[1]) + SPAN <= cutoffHeight;
  });
}

export async function runRetention(sql: Sql, log: Logger, now = Date.now()): Promise<string[]> {
  const [c] = await sql<Array<{ h: number | null }>>`
    select min(height) as h from blocks where time >= ${new Date(now - EVENTS_RETENTION_DAYS * 86_400_000)}`;
  const cutoff = c?.h ?? null;
  if (cutoff === null) return [];
  const parts = await sql<Array<{ name: string }>>`
    select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid
    join pg_class p on p.oid = i.inhparent where p.relname = 'events_raw'`;
  const drop = partitionsToDrop(
    parts.map((p) => p.name),
    cutoff,
  );
  for (const name of drop) {
    await sql.unsafe(`drop table if exists "${name}"`);
    log.info({ partition: name }, 'dropped events_raw partition');
  }
  await sql`delete from auth_nonces where expires_at < now() - interval '1 day'`;
  return drop;
}

export class Maintenance {
  private timer: NodeJS.Timeout | null = null;
  constructor(private readonly d: { sql: Sql; redis: Redis; log: Logger }) {}

  start(): void {
    const loop = async () => {
      try {
        if (await tryLock(this.d.redis, 'indexer:maintenance', 50 * 60_000))
          await runRetention(this.d.sql, this.d.log);
      } catch (e) {
        this.d.log.warn({ err: (e as Error).message }, 'maintenance failed');
      }
      this.timer = setTimeout(loop, 60 * 60_000);
    };
    this.timer = setTimeout(loop, 60_000);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
  }
}
