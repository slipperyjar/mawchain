/**
 * The share card of the waitlist (02 §3.3): a 1200×675 picture (16:9, shown uncropped in an X
 * post) of the MAW glass with the person's X picture in a ripple, their name and handle, and their
 * spot in line. Drawn in the browser on a canvas: nothing is rendered or stored on the server, and
 * the picture is the caller's own, served same-origin by the Worker (`GET /api/me/avatar`) so the
 * canvas stays exportable.
 *
 * It follows the look of the site (03 §11.5): in the glass look, the fluted glass printed as white
 * dots on cyan; in the ink look, the picture sits in the throat of a halftone whirlpool on sky
 * paper. Without WebGL the glass card falls back to the smooth fluted glass and the ink card to
 * plain paper.
 *
 * Colours come from `MAW_COLORS` (the TS mirror of theme-maw.css that the OG cards use), shapes
 * from the brand kit (`MAW_MARK_PATH`), type from the self-hosted Geist faces.
 */
import { BRAND } from '@degen/config';
import { MAW_MARK_PATH } from '@degen/ui/brand';
import { formatCount } from '@degen/ui/format';
import { MAW_COLORS } from '@degen/ui/tokens';
import { PREFIX } from '../content/chain.ts';
import { hexToRgb, printHalftone, type HalftoneFrame } from './halftone.ts';
import type { Look } from './look.ts';

export const CARD = { width: 1200, height: 675 } as const;

export interface CardInput {
  handle: string;
  name: string;
  spot: number | null;
  avatar: CanvasImageSource | null;
  /** the site's host, printed at the bottom (where to join) */
  host: string;
  /** the look of the card; glass when left out */
  look?: Look;
  /**
   * the halftone print behind everything (`glassPrint` or `inkPrint`); null for the stand-in
   * (smooth fluted glass, or plain paper in the ink look)
   */
  print?: CanvasImageSource | null;
}

/** The colours of the card's type and lines in each look. */
interface CardPaint {
  text: string;
  dim: string;
  label: string;
  mark: string;
  frame: string;
  frameAlpha: number;
  ring: string;
  disc: string;
  discText: string;
  glow: string;
}

function paintOf(look: Look): CardPaint {
  const c = MAW_COLORS;
  if (look === 'ink') {
    return {
      text: c.ink,
      dim: c['ink-dim'],
      label: c['cyan-deep'],
      mark: c.ink,
      frame: c['cyan-deep'],
      frameAlpha: 0.5,
      ring: c.white,
      disc: c.ice,
      discText: c.ink,
      glow: c['cyan-deep'],
    };
  }
  return {
    text: c.ink,
    dim: c['ink-dim'],
    label: c['ink-dim'],
    mark: c.ink,
    frame: c.white,
    frameAlpha: 0.75,
    ring: c.white,
    disc: c.ice,
    discText: c.ink,
    glow: c['cyan-deep'],
  };
}

/** Where the picture sits on the card (both looks). */
const PIC = { cx: 905, cy: 300, r: 138 } as const;

/**
 * The glass card's backdrop: the fluted glass printed as white dots on the cyan page, as on the
 * site's heroes, a little dimmer. The dots shrink behind the spot and the lines on the left, so
 * they read; the ribs run on through the picture's side.
 */
export function glassPrint(): HTMLCanvasElement | null {
  const { width: W, height: H } = CARD;
  const frame: HalftoneFrame = {
    time: 0,
    center: [PIC.cx, PIC.cy],
    keep: [330, 400, 290, 250],
    keepStrength: 0.85,
    keepSoft: 120,
    light: [0, 0, 0],
    rings: [],
  };
  return printHalftone(
    W,
    H,
    { scene: 'flutes', seed: 3, cell: 10, screenAngle: 0, dotCenter: true, gain: 0.8 },
    frame,
    {
      dark: hexToRgb(MAW_COLORS.page),
      dot: hexToRgb(MAW_COLORS.white),
      hi: hexToRgb(MAW_COLORS.white),
    },
  );
}

/**
 * The ink card's backdrop: a still halftone whirlpool printed on sky paper. The picture sinks into the
 * top of its empty throat, so the name and handle under it sit on paper; two rings leave the picture,
 * and the dots shrink behind the spot on the left.
 */
export function inkPrint(): HTMLCanvasElement | null {
  const { width: W, height: H } = CARD;
  const frame: HalftoneFrame = {
    time: 4.2,
    center: [PIC.cx, PIC.cy + 110],
    keep: [330, 380, 270, 230],
    keepStrength: 0.88,
    keepSoft: 150,
    light: [0, 0, 0],
    rings: [
      [PIC.cx, PIC.cy, PIC.r + 74, 0.5],
      [PIC.cx, PIC.cy, PIC.r + 150, 0.3],
    ],
  };
  return printHalftone(
    W,
    H,
    { scene: 'vortex', cell: 9, unit: 720, squash: 1, fade: [0, 0] },
    frame,
    {
      dark: hexToRgb(MAW_COLORS.sky),
      dot: hexToRgb(MAW_COLORS.cyan),
      hi: hexToRgb(MAW_COLORS.ink),
    },
  );
}

/** "#1,234", or "#—" while the spot is unknown (held for review). */
export function spotLabel(spot: number | null): string {
  return spot === null ? '#—' : `#${formatCount(spot)}`;
}

export function cardFileName(spot: number | null): string {
  const slug = BRAND.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return spot === null ? `${slug}-waitlist.png` : `${slug}-spot-${spot}.png`;
}

/** Text of the X post that goes with the card. */
export function postText(spot: number | null): string {
  return spot === null
    ? `I'm in line for ${BRAND.name}.`
    : `I'm ${spotLabel(spot)} in line for ${BRAND.name}.`;
}

/** X web intent with the post text and the waitlist link (X cannot attach a picture from a link). */
export function postIntent(spot: number | null, url: string): string {
  const q = new URLSearchParams({ text: postText(spot), url });
  return `https://x.com/intent/post?${q.toString()}`;
}

const DISPLAY = "'Geist', system-ui, -apple-system, 'Segoe UI', sans-serif";
const MONO = "'Geist Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace";

/** Waits for the faces the card uses; resolves anyway when the Font Loading API is missing. */
export async function loadCardFonts(): Promise<void> {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  if (!fonts) return;
  await Promise.all(
    [`600 160px ${DISPLAY}`, `400 36px ${DISPLAY}`, `500 24px ${MONO}`].map((f) =>
      fonts.load(f).catch(() => []),
    ),
  );
}

/** `text`, cut with an ellipsis until it fits `max` px in the current font. */
export function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  const chars = [...text];
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > max) chars.pop();
  return `${chars.join('')}…`;
}

function setSpacing(ctx: CanvasRenderingContext2D, value: string): void {
  if ('letterSpacing' in ctx)
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = value;
}

function alpha(ctx: CanvasRenderingContext2D, a: number, draw: () => void): void {
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = a;
  draw();
  ctx.globalAlpha = prev;
}

/** `#RRGGBB` of a brand colour → `#RRGGBBAA` with an opacity (canvas gradient stops need alpha). */
export function withAlpha(hex: string, a: number): string {
  const byte = Math.round(Math.min(1, Math.max(0, a)) * 255);
  return hex.slice(0, 7) + byte.toString(16).padStart(2, '0');
}

/**
 * Smooth fluted glass, as `flutedGlassSvg` of the OG cards draws it: a cyan gradient, a soft white
 * light and vertical ribs, each lit on one edge and shaded on the other. The glass card's stand-in
 * where WebGL is missing.
 */
function glass(ctx: CanvasRenderingContext2D): void {
  const { width: W, height: H } = CARD;
  const c = MAW_COLORS;
  const base = ctx.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, c['cyan-hi']);
  base.addColorStop(0.55, c.page);
  base.addColorStop(1, c.cyan);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  const lx = W * 0.75;
  const ly = H * 0.42;
  const light = ctx.createRadialGradient(lx, ly, 0, lx, ly, W * 0.5);
  light.addColorStop(0, withAlpha(c.white, 0.8));
  light.addColorStop(0.45, withAlpha(c.white, 0.28));
  light.addColorStop(1, withAlpha(c.white, 0));
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, W, H);

  const rib = 28;
  for (let x = 0; x < W; x += rib) {
    const g = ctx.createLinearGradient(x, 0, x + rib, 0);
    g.addColorStop(0, withAlpha(c.white, 0.34));
    g.addColorStop(0.18, withAlpha(c.white, 0.06));
    g.addColorStop(0.72, withAlpha(c['cyan-deep'], 0.05));
    g.addColorStop(1, withAlpha(c['cyan-deep'], 0.22));
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, rib, H);
  }
}

/** White rings around the picture, fading outwards: the ripple of the brand. */
function ripple(ctx: CanvasRenderingContext2D, cx: number, cy: number, r0: number): void {
  const n = 9;
  for (let i = 0; i < n; i++) {
    const r = r0 + 22 + i * 30;
    const a = 0.8 * (1 - i / n) + 0.04;
    alpha(ctx, a, () => {
      ctx.strokeStyle = MAW_COLORS.white;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    });
    alpha(ctx, a * 0.2, () => {
      ctx.strokeStyle = MAW_COLORS.ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
      ctx.stroke();
    });
  }
}

function sizeOf(img: CanvasImageSource): { w: number; h: number } {
  const s = img as {
    naturalWidth?: number;
    naturalHeight?: number;
    width?: unknown;
    height?: unknown;
  };
  const w = s.naturalWidth ?? (typeof s.width === 'number' ? s.width : 0);
  const h = s.naturalHeight ?? (typeof s.height === 'number' ? s.height : 0);
  return { w, h };
}

function picture(
  ctx: CanvasRenderingContext2D,
  input: CardInput,
  paint: CardPaint,
  cx: number,
  cy: number,
  r: number,
) {
  // soft drop shadow (glass) or cyan glow (ink) under the disc
  ctx.save();
  ctx.shadowColor = paint.glow;
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = input.look === 'ink' ? 0 : 16;
  ctx.fillStyle = paint.disc;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  const { w, h } = input.avatar ? sizeOf(input.avatar) : { w: 0, h: 0 };
  if (input.avatar && w > 0 && h > 0) {
    const scale = Math.max((2 * r) / w, (2 * r) / h);
    ctx.drawImage(input.avatar, cx - (w * scale) / 2, cy - (h * scale) / 2, w * scale, h * scale);
  } else {
    ctx.fillStyle = paint.disc;
    ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    ctx.fillStyle = paint.discText;
    ctx.font = `600 ${Math.round(r * 0.95)}px ${DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((input.handle[0] ?? '?').toUpperCase(), cx, cy + r * 0.04);
  }
  ctx.restore();

  ctx.strokeStyle = paint.ring;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
  ctx.stroke();
}

/** Fills text, over a round stroke of the `halo` colour when one is given. */
function haloText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  halo: string | null,
  width: number,
): void {
  if (halo) {
    ctx.save();
    ctx.strokeStyle = halo;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
    ctx.restore();
  }
  ctx.fillText(text, x, y);
}

function mark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  if (typeof Path2D === 'undefined') return;
  ctx.save();
  ctx.translate(x + size / 2, y + size / 2);
  ctx.scale((size / 200) * 1.08, (size / 200) * 1.08);
  ctx.fillStyle = color;
  ctx.fill(new Path2D(MAW_MARK_PATH));
  ctx.restore();
}

/** Paints the whole card onto a 1200×675 context. */
export function drawCard(ctx: CanvasRenderingContext2D, input: CardInput): void {
  const { width: W, height: H } = CARD;
  const look = input.look ?? 'glass';
  const p = paintOf(look);
  ctx.clearRect(0, 0, W, H);

  // the picture, right half: in its ripple on the glass print, or in the throat of the whirlpool
  const { cx, cy, r } = PIC;
  if (look === 'ink') {
    ctx.fillStyle = MAW_COLORS.sky;
    ctx.fillRect(0, 0, W, H);
    if (input.print) ctx.drawImage(input.print, 0, 0, W, H);
  } else {
    if (input.print) ctx.drawImage(input.print, 0, 0, W, H);
    else glass(ctx);
    ripple(ctx, cx, cy, r);
  }
  picture(ctx, input, p, cx, cy, r);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // on the glass print the name and handle sit on the dots: a halo of the page cyan keeps them clear
  const halo = look === 'glass' && input.print ? MAW_COLORS.page : null;
  ctx.fillStyle = p.text;
  ctx.font = `600 36px ${DISPLAY}`;
  setSpacing(ctx, '-0.02em');
  haloText(ctx, fitText(ctx, input.name || input.handle, 420), cx, cy + r + 78, halo, 12);
  ctx.fillStyle = p.dim;
  ctx.font = `500 24px ${MONO}`;
  setSpacing(ctx, '0px');
  haloText(ctx, fitText(ctx, `@${input.handle}`, 420), cx, cy + r + 116, halo, 10);

  // brand, top left
  ctx.textAlign = 'left';
  mark(ctx, 64, 60, 46, p.mark);
  ctx.fillStyle = p.text;
  ctx.font = `600 34px ${DISPLAY}`;
  setSpacing(ctx, '-0.03em');
  ctx.fillText(BRAND.name, 124, 96);

  // the spot, left
  ctx.font = `500 22px ${MONO}`;
  setSpacing(ctx, '0.12em');
  ctx.fillStyle = p.label;
  ctx.fillText('SPOT IN LINE', 66, 252);

  const label = spotLabel(input.spot);
  let size = 196;
  ctx.fillStyle = p.text;
  setSpacing(ctx, '-0.05em');
  do {
    ctx.font = `600 ${size}px ${DISPLAY}`;
    size -= 6;
  } while (ctx.measureText(label).width > 600 && size > 72);
  ctx.fillText(label, 56, 420);

  ctx.font = `400 36px ${DISPLAY}`;
  setSpacing(ctx, '-0.01em');
  ctx.fillStyle = p.dim;
  ctx.fillText(`in line for ${BRAND.name}`, 64, 478);

  // where to join, bottom left
  ctx.font = `500 22px ${MONO}`;
  setSpacing(ctx, '0.08em');
  ctx.fillStyle = p.dim;
  ctx.fillText(`ONE BLOCK A SECOND · ${PREFIX}…`, 66, H - 104);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, `${input.host}/waitlist`.toUpperCase(), 620), 66, H - 66);

  setSpacing(ctx, '0px');

  // a hairline frame: the card reads as a ticket
  alpha(ctx, p.frameAlpha, () => {
    ctx.strokeStyle = p.frame;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(22, 22, W - 44, H - 44, 30);
    ctx.stroke();
  });
}

export interface RenderedCard {
  /** PNG as a data: URL, for the <img> (the CSP allows data: images, not blob:) */
  dataUrl: string;
  blob: Blob;
}

/** Draws the card on a fresh canvas; null when the browser has no 2D canvas. */
export async function renderCard(input: CardInput): Promise<RenderedCard | null> {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = CARD.width;
  cv.height = CARD.height;
  let ctx: CanvasRenderingContext2D | null;
  try {
    ctx = cv.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx || typeof ctx.roundRect !== 'function') return null;
  await loadCardFonts();
  const print =
    input.print !== undefined ? input.print : input.look === 'ink' ? inkPrint() : glassPrint();
  drawCard(ctx, { ...input, print });
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'));
  if (!blob) return null;
  return { dataUrl: cv.toDataURL('image/png'), blob };
}

/** A blob as a data: URL (the CSP allows data: images, not blob:), or null when it cannot be read. */
export async function dataUrlOf(blob: Blob): Promise<string | null> {
  const bytes = await blob
    .arrayBuffer()
    .then((b) => new Uint8Array(b))
    .catch(() => null);
  if (!bytes || bytes.length === 0) return null;
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(bin)}`;
}

/** The X picture blob → something the canvas can draw (ImageBitmap where available). */
export async function decodePicture(blob: Blob): Promise<CanvasImageSource | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      return null;
    }
  }
  const url = await dataUrlOf(blob);
  if (!url) return null;
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = url;
  });
}
