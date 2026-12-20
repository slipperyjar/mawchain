/**
 * Collection art for the launchpad wizard (P15 §4, step 2a): up to 1,000 images from a zip or a
 * drag-and-drop, ordered naturally by file name (item n = the n-th file). The media service takes
 * png, jpeg, webp and gif up to 2 MB (gif 4 MB) and never SVG (02 §7), so SVG and anything else
 * the browser can decode is rasterized here on a canvas first. An SVG is drawn through an `<img>`
 * (scripts never run there) and only its pixels leave the browser.
 */
import { unzip } from 'fflate';
import { baseName, naturalCompare } from './traits';

export const MAX_ITEMS = 1000;
export const MAX_ZIP_BYTES = 512 * 1024 * 1024;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_GIF_BYTES = 4 * 1024 * 1024;
const RASTER_SIDE = 1024;

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i;
const DIRECT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export interface ArtFile {
  /** path inside the zip or the dropped file name */
  name: string;
  blob: Blob;
}

const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** Junk entries of zips made on macOS and hidden files are skipped. */
export function isArtName(path: string): boolean {
  const file = path.split(/[\\/]/).pop() ?? '';
  if (!file || file.startsWith('.') || /(^|\/)__MACOSX\//.test(path)) return false;
  return IMAGE_EXT.test(file);
}

/** Sorted by file name in natural order; duplicates (same base name) keep the first. */
export function orderArt<T extends { name: string }>(files: readonly T[]): T[] {
  const seen = new Set<string>();
  return [...files]
    .sort((a, b) => naturalCompare(baseName(a.name), baseName(b.name)))
    .filter((f) => {
      const k = baseName(f.name).toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** Whether a file can go to `POST /media` as is, or needs the canvas first. */
export function needsRaster(name: string, size: number): boolean {
  const ext = extOf(name);
  if (!DIRECT[ext]) return true;
  return size > (ext === 'gif' ? MAX_GIF_BYTES : MAX_BYTES);
}

export interface ZipContents {
  art: ArtFile[];
  /** the first `.csv` in the archive (traits) */
  csv: string | null;
  skipped: number;
}

/** Unpacks a zip off the main thread (fflate workers) and keeps the images and the first CSV. */
export function readZip(file: File): Promise<ZipContents> {
  if (file.size > MAX_ZIP_BYTES)
    return Promise.reject(new Error('The zip is over 512 MB: split the collection art'));
  return file.arrayBuffer().then(
    (buf) =>
      new Promise<ZipContents>((resolve, reject) => {
        let skipped = 0;
        let csvName: string | null = null;
        unzip(
          new Uint8Array(buf),
          {
            filter: (f) => {
              if (/(^|\/)__MACOSX\//.test(f.name) || f.name.endsWith('/')) return false;
              if (/\.csv$/i.test(f.name) && csvName === null) {
                csvName = f.name;
                return true;
              }
              if (isArtName(f.name)) return true;
              skipped++;
              return false;
            },
          },
          (err, out) => {
            if (err) {
              reject(new Error(`Could not read the zip: ${err.message}`));
              return;
            }
            const art: ArtFile[] = [];
            let csv: string | null = null;
            for (const [name, bytes] of Object.entries(out)) {
              if (name === csvName) {
                csv = new TextDecoder().decode(bytes);
                continue;
              }
              const type = DIRECT[extOf(name)] ?? (extOf(name) === 'svg' ? 'image/svg+xml' : '');
              art.push({ name, blob: new Blob([bytes as BlobPart], { type }) });
            }
            resolve({ art: orderArt(art), csv, skipped });
          },
        );
      }),
  );
}

function loadImage(blob: Blob, svg: boolean): Promise<HTMLImageElement> {
  const typed =
    svg && blob.type !== 'image/svg+xml' ? new Blob([blob], { type: 'image/svg+xml' }) : blob;
  const url = URL.createObjectURL(typed);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The browser could not decode this image'));
    img.src = url;
  }).finally(() => URL.revokeObjectURL(url)) as Promise<HTMLImageElement>;
}

/** Draws any decodable image (SVG included) to a webp of at most 1024 px on the long side. */
export async function rasterize(blob: Blob, name: string): Promise<Blob> {
  const svg = extOf(name) === 'svg' || blob.type === 'image/svg+xml';
  const img = await loadImage(blob, svg);
  const w0 = img.naturalWidth || (svg ? RASTER_SIDE : 0);
  const h0 = img.naturalHeight || (svg ? RASTER_SIDE : 0);
  if (!w0 || !h0) throw new Error('The image has no size');
  // vectors are drawn at the full 1024 px, rasters are only ever scaled down
  const fit = RASTER_SIDE / Math.max(w0, h0);
  const scale = svg ? fit : Math.min(1, fit);
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.drawImage(img, 0, 0, w, h);
  const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.92));
  const png = out ?? (await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png')));
  if (!png) throw new Error('Could not encode the image');
  if (png.size > MAX_BYTES) throw new Error('The image is still over 2 MB after resizing');
  return png;
}

/** A file ready for `POST /media` (kind `nft`): as is when the service accepts it, else rasterized. */
export async function prepareArt(f: ArtFile): Promise<{ blob: Blob; filename: string }> {
  if (!needsRaster(f.name, f.blob.size)) {
    const ext = extOf(f.name);
    const type = DIRECT[ext] as string;
    const blob = f.blob.type === type ? f.blob : new Blob([f.blob], { type });
    return { blob, filename: `${baseName(f.name).slice(0, 60) || 'art'}.${ext}` };
  }
  const blob = await rasterize(f.blob, f.name);
  const ext = blob.type === 'image/png' ? 'png' : 'webp';
  return { blob, filename: `${baseName(f.name).slice(0, 60) || 'art'}.${ext}` };
}

/** Runs `fn` over `items` with at most `n` in flight; stops at the first error or abort. */
export async function runPool<T, R>(
  items: readonly T[],
  n: number,
  fn: (x: T, i: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed: unknown = null;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length && failed === null) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const i = next++;
        try {
          out[i] = await fn(items[i] as T, i);
        } catch (e) {
          failed = e;
          throw e;
        }
      }
    }),
  );
  return out;
}
