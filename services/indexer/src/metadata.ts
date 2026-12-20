/**
 * NFT metadata worker (P06 §1): fetches `token_uri` JSON of pending items through the SSRF-safe
 * fetcher, keeps only sanitized fields (name, image, attributes), retries with backoff, and after
 * each batch rebuilds the trait counts and rarity ranks of the touched collections.
 *
 * Metadata is untrusted: strings are cut and cleaned of control, bidi and zero-width characters,
 * images must be https (ipfs is rewritten to the gateway), at most 50 attributes.
 */
import { cleanText } from '@degen/sdk/core';
import { KEYS, rarity, type Logger, type Redis, type Sql } from '@degen/service-shared';
import type { IndexerMetrics } from './metrics.ts';
import { displayUrl, safeFetchText, type UrlAlias } from './safe-fetch.ts';

const BATCH = 50;
const CONCURRENCY = 8;
const MAX_ATTEMPTS = 6;
const MAX_ATTRIBUTES = 50;

export interface NftMetadata {
  name: string | null;
  image: string | null;
  attributes: Array<{ trait_type: string; value: string }>;
}

/** Parses and sanitizes a metadata document; throws when it is not a JSON object. */
export function parseMetadata(body: string, gateway: string, allowPrivate = false): NftMetadata {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    throw new Error('metadata is not JSON');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc))
    throw new Error('metadata is not an object');
  const o = doc as Record<string, unknown>;
  const name = typeof o.name === 'string' ? cleanText(o.name, 128) || null : null;
  let image: string | null = null;
  if (typeof o.image === 'string')
    image = displayUrl(o.image, { ipfsGateway: gateway, allowPrivate });
  const attributes: NftMetadata['attributes'] = [];
  const seen = new Set<string>();
  if (Array.isArray(o.attributes))
    for (const a of o.attributes) {
      if (attributes.length >= MAX_ATTRIBUTES) break;
      if (!a || typeof a !== 'object') continue;
      const r = a as Record<string, unknown>;
      const type = typeof r.trait_type === 'string' ? cleanText(r.trait_type, 64) : '';
      const raw =
        typeof r.value === 'string' || typeof r.value === 'number' || typeof r.value === 'boolean'
          ? String(r.value)
          : '';
      const value = cleanText(raw, 64);
      if (!type || !value || seen.has(type)) continue;
      seen.add(type);
      attributes.push({ trait_type: type, value });
    }
  return { name, image, attributes };
}

export class MetadataWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  private wakeRequested = false;

  constructor(
    private readonly d: {
      sql: Sql;
      redis: Redis;
      log: Logger;
      metrics: IndexerMetrics;
      ipfsGateway: string;
      allowPrivate: boolean;
      aliases?: ReadonlyArray<UrlAlias>;
    },
  ) {}

  start(): void {
    this.schedule(0);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** New pending items: run soon. */
  wake(): void {
    if (this.running) {
      this.wakeRequested = true;
      return;
    }
    this.schedule(200);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.loop(), ms);
  }

  private async loop(): Promise<void> {
    this.running = true;
    let more = false;
    try {
      more = await this.runBatch();
    } catch (e) {
      this.d.log.warn({ err: (e as Error).message }, 'metadata batch failed');
    } finally {
      this.running = false;
    }
    const again = more || this.wakeRequested;
    this.wakeRequested = false;
    this.schedule(again ? 100 : 5_000);
  }

  /** Processes one batch; returns true when more items are due. */
  async runBatch(): Promise<boolean> {
    const { sql, redis, log, metrics } = this.d;
    type Pending = {
      collection: string;
      nft_id: string;
      metadata_uri: string | null;
      metadata_attempts: number;
    };
    const items: Pending[] = await sql<Pending[]>`
      select collection, nft_id, metadata_uri, metadata_attempts from nft_items
      where metadata_status = 'pending' and metadata_next_at <= now()
      order by metadata_next_at limit ${BATCH}`;
    if (items.length === 0) return false;
    // Unrevealed items share the placeholder URI: fetch every distinct URI once.
    const byUri = new Map<string, Pending[]>();
    for (const it of items) {
      const k = it.metadata_uri ?? '';
      byUri.set(k, [...(byUri.get(k) ?? []), it]);
    }
    const uris = [...byUri.keys()];
    const results = new Map<string, NftMetadata | Error>();
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, uris.length) }, async () => {
        while (i < uris.length) {
          const uri = uris[i++] as string;
          if (!uri) {
            results.set(uri, new Error('no token URI'));
            continue;
          }
          try {
            const res = await safeFetchText(uri, {
              ipfsGateway: this.d.ipfsGateway,
              allowPrivate: this.d.allowPrivate,
              aliases: this.d.aliases,
            });
            results.set(uri, parseMetadata(res.body, this.d.ipfsGateway, this.d.allowPrivate));
            metrics.metadataFetched.inc({ result: 'ok' });
          } catch (e) {
            results.set(uri, e as Error);
            metrics.metadataFetched.inc({ result: 'error' });
          }
        }
      }),
    );
    const touched = new Set<string>();
    const ok = {
      c: [] as string[],
      id: [] as string[],
      name: [] as Array<string | null>,
      image: [] as Array<string | null>,
      attrs: [] as string[],
    };
    const bad = {
      c: [] as string[],
      id: [] as string[],
      err: [] as string[],
      status: [] as string[],
      next: [] as Date[],
    };
    for (const [uri, list] of byUri) {
      const r = results.get(uri);
      for (const it of list) {
        if (r && !(r instanceof Error)) {
          ok.c.push(it.collection);
          ok.id.push(it.nft_id);
          ok.name.push(r.name);
          ok.image.push(r.image);
          ok.attrs.push(JSON.stringify(r.attributes));
          touched.add(it.collection);
        } else {
          const attempts = it.metadata_attempts + 1;
          bad.c.push(it.collection);
          bad.id.push(it.nft_id);
          bad.err.push(cleanText(r instanceof Error ? r.message : 'unknown error', 200));
          bad.status.push(attempts >= MAX_ATTEMPTS ? 'error' : 'pending');
          bad.next.push(new Date(Date.now() + Math.min(6 * 3_600_000, 30_000 * 2 ** attempts)));
        }
      }
    }
    if (ok.c.length)
      await sql`update nft_items i set name = x.n, image = x.im, attributes = x.a::jsonb, metadata_status = 'ok',
          metadata_error = null, metadata_attempts = 0
        from unnest(${ok.c}::text[], ${ok.id}::text[], ${ok.name}::text[], ${ok.image}::text[], ${ok.attrs}::text[]) as x(c, id, n, im, a)
        where i.collection = x.c and i.nft_id = x.id`;
    if (bad.c.length)
      await sql`update nft_items i set metadata_status = x.s, metadata_error = x.e, metadata_attempts = i.metadata_attempts + 1,
          metadata_next_at = x.nx
        from unnest(${bad.c}::text[], ${bad.id}::text[], ${bad.err}::text[], ${bad.status}::text[], ${bad.next}::timestamptz[])
          as x(c, id, e, s, nx)
        where i.collection = x.c and i.nft_id = x.id`;
    for (const c of touched) await this.rebuildRarity(c);
    if (touched.size) await redis.sadd(KEYS.dirtyCollections, ...touched);
    if (bad.c.length) log.debug({ failed: bad.c.length }, 'metadata fetch failures');
    return items.length === BATCH;
  }

  /** Trait counts and rarity ranks of one collection, from items with loaded metadata. */
  async rebuildRarity(collection: string): Promise<void> {
    const { sql } = this.d;
    const items = await sql<
      Array<{ nft_id: string; attributes: Array<{ trait_type: string; value: string }> }>
    >`
      select nft_id, attributes from nft_items where collection = ${collection} and metadata_status = 'ok'`;
    const counts = new Map<string, { t: string; v: string; n: number }>();
    for (const it of items)
      for (const a of it.attributes) {
        const k = `${a.trait_type}\u0000${a.value}`;
        const cur = counts.get(k) ?? { t: a.trait_type, v: a.value, n: 0 };
        cur.n += 1;
        counts.set(k, cur);
      }
    const ranks = rarity(items.map((it) => ({ id: it.nft_id, attributes: it.attributes })));
    const traits = [...counts.values()];
    const ids = [...ranks.keys()];
    await sql.begin(async (tx) => {
      await tx`delete from nft_traits where collection = ${collection}`;
      if (traits.length)
        await tx`insert into nft_traits (collection, trait_type, value, count)
          select ${collection}, x.t, x.v, x.n from unnest(${traits.map((t) => t.t)}::text[], ${traits.map((t) => t.v)}::text[],
            ${traits.map((t) => t.n)}::int[]) as x(t, v, n)`;
      if (ids.length)
        await tx`update nft_items i set rarity_score = x.s, rarity_rank = x.r
          from unnest(${ids}::text[], ${ids.map((id) => ranks.get(id)?.score ?? 0)}::float8[], ${ids.map((id) => ranks.get(id)?.rank ?? 0)}::int[])
            as x(id, s, r)
          where i.collection = ${collection} and i.nft_id = x.id`;
    });
  }
}
