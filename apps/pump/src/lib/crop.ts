/**
 * Square (1:1) crop for coin images before upload (P11 §2). The user pans and zooms inside a
 * square viewport; at zoom 1 the shorter side fills it. Pure geometry here, the canvas step is in
 * `cropToBlob`. Animated GIFs are uploaded as they are (a canvas would drop the animation); the
 * server re-encodes every upload to webp ≤ 1024 px (02 §7).
 */

export const CROP_OUTPUT_PX = 1024;
export const MAX_ZOOM = 4;
/** Upload limits of POST /media (02 §7). */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_GIF_BYTES = 4 * 1024 * 1024;
export const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

export interface CropRect {
  sx: number;
  sy: number;
  size: number;
}

/** Largest pan (viewport px) in each direction that still keeps the square covered. */
export function maxOffset(w: number, h: number, zoom: number, viewport: number) {
  const scale = (viewport / Math.min(w, h)) * zoom;
  return {
    x: Math.max(0, (w * scale - viewport) / 2),
    y: Math.max(0, (h * scale - viewport) / 2),
  };
}

export function clampOffset(
  w: number,
  h: number,
  zoom: number,
  viewport: number,
  dx: number,
  dy: number,
): { dx: number; dy: number } {
  const m = maxOffset(w, h, zoom, viewport);
  return { dx: Math.max(-m.x, Math.min(m.x, dx)), dy: Math.max(-m.y, Math.min(m.y, dy)) };
}

/**
 * Source square of the natural image for zoom `zoom` (≥ 1) and pan (dx, dy) in viewport pixels
 * (positive = image moved right/down, so the crop moves left/up).
 */
export function cropRect(
  w: number,
  h: number,
  zoom: number,
  viewport: number,
  dx: number,
  dy: number,
): CropRect {
  const z = Math.max(1, Math.min(MAX_ZOOM, zoom));
  const scale = (viewport / Math.min(w, h)) * z;
  const size = viewport / scale;
  const { dx: cx, dy: cy } = clampOffset(w, h, z, viewport, dx, dy);
  const sx = Math.min(Math.max((w - size) / 2 - cx / scale, 0), w - size);
  const sy = Math.min(Math.max((h - size) / 2 - cy / scale, 0), h - size);
  return { sx, sy, size };
}

/** Why a picked file cannot be used, or null. */
export function checkImageFile(file: { type: string; size: number }): string | null {
  if (!(ACCEPTED_TYPES as readonly string[]).includes(file.type))
    return 'Use PNG, JPEG, WebP or GIF';
  const max = file.type === 'image/gif' ? MAX_GIF_BYTES : MAX_UPLOAD_BYTES;
  if (file.size > max) return `Image is over ${max / 1024 / 1024} MB`;
  return null;
}

/** Draws the crop into a square canvas and returns it as PNG (lossless; the server makes webp). */
export async function cropToBlob(img: HTMLImageElement, rect: CropRect): Promise<Blob> {
  const out = Math.min(CROP_OUTPUT_PX, Math.round(rect.size));
  const canvas = document.createElement('canvas');
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available in this browser');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, rect.sx, rect.sy, rect.size, rect.size, 0, 0, out, out);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('Could not encode the image');
  if (blob.size > MAX_UPLOAD_BYTES) {
    const jpeg = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    if (jpeg) return jpeg;
  }
  return blob;
}
