/**
 * Media (02 §7): magic-byte check (png, jpeg, webp, gif), re-encode to webp with sharp (animated
 * gif/webp stay animated), EXIF dropped (orientation applied first), longest side ≤ 1024 px
 * (banners 1500 px), sha256 of the output, stored as `media/{sha256}.webp` in R2/S3 with a one-year
 * immutable cache. Locally without S3 the files go to `MEDIA_DIR` and the API serves `/media/*`.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp, { type OutputInfo } from 'sharp';
import type { ApiEnv } from '@degen/service-shared';
import { badRequest } from './errors.ts';

export type MediaKind = 'image' | 'banner' | 'nft';
export const MAX_SIDE: Record<MediaKind, number> = { image: 1024, banner: 1500, nft: 1024 };
export const MAX_BYTES = { static: 2 * 1024 * 1024, gif: 4 * 1024 * 1024 };
/**
 * Decode budget: 25 megapixels (5,000 × 5,000), every frame of an animation counted. Token logos,
 * banners and NFT media never need more, and a tiny, highly compressible file must not buy seconds
 * of CPU in the decoder.
 */
export const MAX_INPUT_PIXELS = 25_000_000;

export interface MediaStore {
  readonly kind: 's3' | 'fs' | 'memory';
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** Only the fs and memory stores can serve files themselves. */
  get?(key: string): Promise<Buffer | null>;
}

export class S3MediaStore implements MediaStore {
  readonly kind = 's3' as const;
  private readonly client: S3Client;
  constructor(private readonly cfg: NonNullable<ApiEnv['s3']>) {
    this.client = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
      forcePathStyle: true,
    });
  }
  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.cfg.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }
  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }
}

export class FsMediaStore implements MediaStore {
  readonly kind = 'fs' as const;
  constructor(private readonly dir: string) {}
  private path(key: string): string {
    if (!isMediaKey(key)) throw new Error('bad media key');
    return join(this.dir, key.slice('media/'.length));
  }
  async put(key: string, body: Buffer): Promise<void> {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }
  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(key));
    } catch {
      return null;
    }
  }
}

export class MemoryMediaStore implements MediaStore {
  readonly kind = 'memory' as const;
  readonly files = new Map<string, Buffer>();
  async put(key: string, body: Buffer): Promise<void> {
    this.files.set(key, body);
  }
  async delete(key: string): Promise<void> {
    this.files.delete(key);
  }
  async get(key: string): Promise<Buffer | null> {
    return this.files.get(key) ?? null;
  }
}

export function createMediaStore(env: ApiEnv): MediaStore | null {
  if (env.s3) return new S3MediaStore(env.s3);
  if (env.mediaDir) return new FsMediaStore(env.mediaDir);
  return null;
}

export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'gif';

/** Format by magic bytes, null when the bytes are not one of the accepted formats. */
export function sniffImage(b: Buffer): ImageFormat | null {
  if (
    b.length >= 8 &&
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (
    b.length >= 12 &&
    b.toString('latin1', 0, 4) === 'RIFF' &&
    b.toString('latin1', 8, 12) === 'WEBP'
  )
    return 'webp';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
  return null;
}

export interface ProcessedImage {
  sha256: string;
  body: Buffer;
  width: number;
  height: number;
}

export async function processImage(input: Buffer, kind: MediaKind): Promise<ProcessedImage> {
  const fmt = sniffImage(input);
  if (!fmt) throw badRequest('only png, jpeg, webp and gif images are accepted');
  const limit = fmt === 'gif' ? MAX_BYTES.gif : MAX_BYTES.static;
  if (input.length > limit) throw badRequest(`image is larger than ${limit / 1024 / 1024} MB`);
  const animated = fmt === 'gif' || fmt === 'webp';
  const side = MAX_SIDE[kind];
  let pixels: number;
  try {
    // Header only: no pixel is decoded before the budget check.
    const meta = await sharp(input, { animated, limitInputPixels: false }).metadata();
    const frameHeight = meta.pageHeight ?? meta.height ?? 0;
    pixels = (meta.width ?? 0) * frameHeight * (animated ? (meta.pages ?? 1) : 1);
  } catch {
    throw badRequest('image could not be decoded');
  }
  if (pixels <= 0) throw badRequest('image could not be decoded');
  if (pixels > MAX_INPUT_PIXELS) {
    throw badRequest(`image is larger than ${MAX_INPUT_PIXELS / 1_000_000} megapixels`);
  }
  let out: { data: Buffer; info: OutputInfo };
  try {
    out = await sharp(input, { animated, limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw badRequest('image could not be decoded');
  }
  const pageHeight = (out.info as OutputInfo & { pageHeight?: number }).pageHeight;
  return {
    sha256: createHash('sha256').update(out.data).digest('hex'),
    body: out.data,
    width: out.info.width,
    height: animated && pageHeight ? pageHeight : out.info.height,
  };
}

export const mediaKey = (sha: string) => `media/${sha}.webp`;

/** Collection metadata folder (P15, 02 §7): `media/collections/{tmpId}/{n|placeholder}.json`. */
export const collectionDocKey = (tmpId: string, file: string) =>
  `media/collections/${tmpId}/${file}.json`;
/** Allowlist file (P15, 02 §7): `media/allowlists/{root}.json`. */
export const allowlistKey = (root: string) => `media/allowlists/${root}.json`;

const KEY_RE =
  /^media\/(?:[0-9a-f]{64}\.webp|collections\/[0-9a-f]{32}\/(?:[1-9]\d{0,5}|placeholder)\.json|allowlists\/[0-9a-f]{64}\.json)$/;

/** The only storage keys the API writes and serves (images, collection documents, allowlists). */
export function isMediaKey(key: string): boolean {
  return KEY_RE.test(key);
}

/** Content type of a storage key. */
export const contentTypeOf = (key: string) =>
  key.endsWith('.json') ? 'application/json; charset=utf-8' : 'image/webp';

/** sha256 of a media URL of ours (`{MEDIA_BASE_URL}/{sha}.webp`), null for any other URL. */
export function mediaShaOf(url: string | null | undefined, baseUrl: string): string | null {
  if (!url || !url.startsWith(`${baseUrl}/`)) return null;
  const m = /^([0-9a-f]{64})\.webp$/.exec(url.slice(baseUrl.length + 1));
  return m?.[1] ?? null;
}
