/**
 * POST /media (02 §7): multipart field `file` (+ optional field `kind=banner`), session required.
 * The image is checked by magic bytes, re-encoded to webp and stored as `media/{sha256}.webp`.
 * Uploads are content-addressed: the same picture uploaded twice is one file and one row.
 * Orphans (not referenced within 24 h) are removed by the cron in main.ts.
 */
import type { MultipartFile } from '@fastify/multipart';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { badRequest, notConfigured } from '../errors.ts';
import { requireSession } from '../guards.ts';
import { randomBytes } from 'node:crypto';
import { addressKind } from '@degen/sdk/address';
import { cleanText } from '@degen/sdk/core';
import { cleanMultiline } from '@degen/service-shared';
import { buildTree } from '@degen/sdk/merkle';
import { z } from 'zod';
import {
  MAX_BYTES,
  allowlistKey,
  collectionDocKey,
  mediaKey,
  mediaShaOf,
  processImage,
  type MediaKind,
} from '../media.ts';
import { hit } from '../rate-limit.ts';

/** Per address: 30 uploads per hour (the per-IP public limit applies too). */
export const MEDIA_LIMITS = [{ windowMs: 3_600_000, max: 30 }];
/** `kind=nft` (P15): collection art has its own quota so a creator can upload a whole drop. */
export const NFT_MEDIA_LIMITS = [{ windowMs: 3_600_000, max: 1_000 }];
/** `POST /media/collection` (P15): published folders per address. */
export const COLLECTION_LIMITS = [{ windowMs: 3_600_000, max: 10 }];

export async function mediaRoutes(app: App, d: Deps): Promise<void> {
  app.post(
    '/media',
    {
      schema: {
        tags: ['media'],
        security: [{ session: [] }],
        consumes: ['multipart/form-data'],
        response: { 200: S.MediaUploadSchema },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      const store = d.media;
      if (!store)
        throw notConfigured('Media uploads', [
          'S3_ENDPOINT',
          'S3_BUCKET',
          'S3_ACCESS_KEY',
          'S3_SECRET_KEY',
        ]);
      if (!req.isMultipart())
        throw badRequest('multipart/form-data with a "file" field is required');

      let kind: MediaKind = 'image';
      let file: Buffer | null = null;
      let counted = false;
      for await (const part of req.parts()) {
        if (part.type === 'field') {
          if (part.fieldname === 'kind') {
            if (part.value !== 'image' && part.value !== 'banner' && part.value !== 'nft')
              throw badRequest('kind must be image, banner or nft');
            kind = part.value;
          }
          continue;
        }
        if (!counted) {
          // counted before the file is read, against the quota of the kind (fields come first)
          counted = true;
          if (kind === 'nft') await hit(d.redis, 'media-nft', s.addr, NFT_MEDIA_LIMITS);
          else await hit(d.redis, 'media', s.addr, MEDIA_LIMITS);
        }
        if (part.fieldname !== 'file') {
          part.file.resume();
          continue;
        }
        file = await readLimited(part, MAX_BYTES.gif);
      }
      if (!file) {
        if (!counted) await hit(d.redis, 'media', s.addr, MEDIA_LIMITS);
        throw badRequest('field "file" is missing');
      }

      const img = await processImage(file, kind);
      await store.put(mediaKey(img.sha256), img.body, 'image/webp');
      await d.sql`
        insert into media (sha256, owner, kind, width, height, bytes)
        values (${img.sha256}, ${s.addr}, ${kind}, ${img.width}, ${img.height}, ${img.body.length})
        on conflict (sha256) do nothing`;
      return {
        sha256: img.sha256,
        url: `${d.env.mediaBaseUrl}/${img.sha256}.webp`,
        width: img.width,
        height: img.height,
      };
    },
  );
}

const imageUrl = z.string().min(1).max(512);
const label = z.string().max(256);
const CollectionBody = z.object({
  image: imageUrl.optional(),
  description: z.string().max(4000).optional(),
  items: z
    .array(
      z.object({
        name: label,
        image: imageUrl,
        attributes: z
          .array(
            z.object({
              trait_type: label,
              value: z.union([label, z.number().finite(), z.boolean()]),
            }),
          )
          .max(50)
          .optional(),
      }),
    )
    .max(1000)
    .optional(),
  placeholder: z.object({ name: label, image: imageUrl }).optional(),
  allowlists: z
    .array(z.object({ addresses: z.array(z.string().max(128)).min(1).max(10_000) }))
    .max(10)
    .optional(),
});
type CollectionBody = z.infer<typeof CollectionBody>;

interface MetadataDoc {
  name: string;
  description?: string;
  image: string;
  attributes: Array<{ trait_type: string; value: string }>;
}

/** Item attributes: cleaned like the indexer does (02 §7), one value per trait type, empty ones dropped. */
export function cleanAttributes(
  attrs: NonNullable<NonNullable<CollectionBody['items']>[number]['attributes']>,
): MetadataDoc['attributes'] {
  const out: MetadataDoc['attributes'] = [];
  const seen = new Set<string>();
  for (const a of attrs) {
    const type = cleanText(a.trait_type, 64);
    const value = cleanText(String(a.value), 64);
    if (!type || !value || seen.has(type)) continue;
    seen.add(type);
    out.push({ trait_type: type, value });
  }
  return out;
}

/** Runs `fn` over `items` with at most `n` in flight. */
async function pool<T>(items: readonly T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++] as T);
    }),
  );
}

export async function collectionMediaRoutes(app: App, d: Deps): Promise<void> {
  app.post(
    '/media/collection',
    {
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        tags: ['media'],
        security: [{ session: [] }],
        body: CollectionBody,
        response: { 200: S.NftCollectionUploadSchema },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      const store = d.media;
      if (!store)
        throw notConfigured('Media uploads', [
          'S3_ENDPOINT',
          'S3_BUCKET',
          'S3_ACCESS_KEY',
          'S3_SECRET_KEY',
        ]);
      const body = req.body;
      const items = body.items ?? [];
      const lists = body.allowlists ?? [];
      if (!body.image && items.length === 0 && !body.placeholder && lists.length === 0)
        throw badRequest('nothing to publish: add image, items, placeholder or allowlists');

      // every image must be an upload of this API
      const shaOf = (url: string, what: string) => {
        const sha = mediaShaOf(url, d.env.mediaBaseUrl);
        if (!sha) throw badRequest(`${what} must be an uploaded image (POST /media)`);
        return sha;
      };
      const shas = new Set<string>();
      if (body.image) shas.add(shaOf(body.image, 'image'));
      if (body.placeholder) shas.add(shaOf(body.placeholder.image, 'placeholder.image'));
      items.forEach((it, i) => shas.add(shaOf(it.image, `items[${i}].image`)));
      if (shas.size) {
        const found = await d.sql<Array<{ sha256: string }>>`
          select sha256 from media where sha256 = any(${[...shas]}::text[])`;
        if (found.length !== shas.size)
          throw badRequest('an image was not found: upload it again (POST /media)');
      }

      // allowlists: wallet accounts only, sorted and unique, root per 01 §10
      const allowlists = lists.map((l, i) => {
        const addresses = [...new Set(l.addresses.map((a) => a.trim()))].sort();
        const bad = addresses.find((a) => addressKind(a) !== 'account');
        if (bad !== undefined)
          throw badRequest(`allowlists[${i}]: ${cleanText(bad, 64)} is not a wallet address`);
        return { root: buildTree(addresses).rootHex, addresses };
      });

      await hit(d.redis, 'media-collection', s.addr, COLLECTION_LIMITS);

      const base = d.env.nftUriBase;
      const description = body.description ? (cleanMultiline(body.description, 1000) ?? '') : '';
      const tmpId = randomBytes(16).toString('hex');
      // documents carry the public, immutable image URL (the same base as the on-chain URIs)
      const publicImage = (url: string) => `${base}/${mediaShaOf(url, d.env.mediaBaseUrl)}.webp`;
      const doc = (name: string, image: string, attributes: MetadataDoc['attributes']) => {
        const out: MetadataDoc = { name, image: publicImage(image), attributes };
        if (description) out.description = description;
        return Buffer.from(JSON.stringify(out));
      };
      const JSON_TYPE = 'application/json; charset=utf-8';
      await pool(
        items.map((it, i) => ({ it, n: i + 1 })),
        16,
        async ({ it, n }) => {
          const name = cleanText(it.name, 64) || `#${n}`;
          await store.put(
            collectionDocKey(tmpId, String(n)),
            doc(name, it.image, cleanAttributes(it.attributes ?? [])),
            JSON_TYPE,
          );
        },
      );
      if (body.placeholder) {
        await store.put(
          collectionDocKey(tmpId, 'placeholder'),
          doc(cleanText(body.placeholder.name, 64) || 'Unrevealed', body.placeholder.image, []),
          JSON_TYPE,
        );
      }
      for (const l of allowlists) {
        const [known] = await d.sql<
          Array<{ root: string }>
        >`select root from nft_allowlists where root = ${l.root}`;
        if (known) continue; // content-addressed: the same root is the same list, written once
        await store.put(
          allowlistKey(l.root),
          Buffer.from(JSON.stringify({ root: l.root, addresses: l.addresses })),
          JSON_TYPE,
        );
        await d.sql`
          insert into nft_allowlists (root, addresses, count, owner)
          values (${l.root}, ${JSON.stringify(l.addresses)}::text::jsonb, ${l.addresses.length}, ${s.addr})
          on conflict (root) do nothing`;
      }
      if (items.length || body.placeholder)
        await d.sql`
          insert into media_collections (tmp_id, owner, count, placeholder)
          values (${tmpId}, ${s.addr}, ${items.length}, ${!!body.placeholder})`;
      if (shas.size)
        await d.sql`update media set referenced_at = coalesce(referenced_at, now())
          where sha256 = any(${[...shas]}::text[])`;

      const avatarSha = body.image ? mediaShaOf(body.image, d.env.mediaBaseUrl) : null;
      return {
        tmpId,
        imageUri: avatarSha ? `${base}/${avatarSha}.webp` : null,
        baseUri: items.length ? `${base}/collections/${tmpId}/` : null,
        placeholderUri: body.placeholder ? `${base}/collections/${tmpId}/placeholder.json` : null,
        count: items.length,
        allowlists: allowlists.map((l) => ({
          root: l.root,
          uri: `${base}/allowlists/${l.root}.json`,
          count: l.addresses.length,
        })),
      };
    },
  );
}

/** Reads a multipart file stream; anything above `max` bytes is rejected without buffering it all. */
async function readLimited(part: MultipartFile, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of part.file) {
    size += (chunk as Buffer).length;
    if (size > max) {
      part.file.resume();
      throw badRequest(`image is too large (${max / 1024 / 1024} MB max)`);
    }
    chunks.push(chunk as Buffer);
  }
  if (part.file.truncated) throw badRequest(`image is too large (${max / 1024 / 1024} MB max)`);
  return Buffer.concat(chunks);
}
