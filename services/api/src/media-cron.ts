/**
 * Orphan media cron (02 §7): uploads that within 24 h appeared neither on-chain (token image,
 * collection image) nor in a profile, token or collection banner, published collection folder (P15)
 * or comment are deleted from storage and the DB.
 * Runs hourly on one API instance (Redis lock).
 */
import { tryLock } from '@degen/service-shared';
import type { Deps } from './context.ts';
import { mediaKey } from './media.ts';

export const ORPHAN_AFTER_MS = 24 * 3_600_000;

export async function sweepOrphanMedia(
  d: Deps,
  now = Date.now(),
): Promise<{ marked: number; deleted: number }> {
  const store = d.media;
  if (!store) return { marked: 0, deleted: 0 };
  const base = d.env.mediaBaseUrl;
  const urlOf = d.sql`(${`${base}/`}::text || m.sha256 || '.webp')`;
  // late references (the indexer and the routes mark most of them already)
  const marked = await d.sql`
    update media m set referenced_at = now()
    where m.referenced_at is null and (
      exists (select 1 from tokens t where t.image_sha256 = m.sha256 or t.image = ${urlOf})
      or exists (select 1 from nft_collections c where c.image = ${urlOf})
      or exists (select 1 from nft_collection_profiles cp where cp.banner = ${urlOf})
      or exists (select 1 from profiles p where p.avatar = ${urlOf})
      or exists (select 1 from token_profiles tp where tp.banner = ${urlOf})
      or exists (select 1 from comments cm where cm.image_url = ${urlOf} and cm.deleted_at is null)
    )`;
  const orphans = await d.sql<Array<{ sha256: string }>>`
    select sha256 from media where referenced_at is null and created_at < ${new Date(now - ORPHAN_AFTER_MS)} limit 1000`;
  let deleted = 0;
  for (const o of orphans) {
    try {
      // row first: a reference that lands meanwhile keeps the row, and then the file stays too
      const res =
        await d.sql`delete from media where sha256 = ${o.sha256} and referenced_at is null`;
      if (res.count === 0) continue;
      await store.delete(mediaKey(o.sha256));
      deleted++;
    } catch (err) {
      d.log.warn(
        { sha256: o.sha256, err: err instanceof Error ? err.message : String(err) },
        'orphan media delete failed',
      );
    }
  }
  return { marked: marked.count, deleted };
}

/** Hourly loop; returns a stop function. */
export function startMediaCron(d: Deps, everyMs = 3_600_000): () => void {
  const run = async () => {
    if (!(await tryLock(d.redis, 'media-orphans', everyMs - 60_000).catch(() => false))) return;
    const res = await sweepOrphanMedia(d);
    if (res.deleted || res.marked) d.log.info(res, 'orphan media sweep');
  };
  const first = setTimeout(
    () =>
      void run().catch((err: Error) =>
        d.log.warn({ err: err.message }, 'orphan media sweep failed'),
      ),
    60_000,
  );
  const t = setInterval(
    () =>
      void run().catch((err: Error) =>
        d.log.warn({ err: err.message }, 'orphan media sweep failed'),
      ),
    everyMs,
  );
  first.unref();
  t.unref();
  return () => {
    clearTimeout(first);
    clearInterval(t);
  };
}
