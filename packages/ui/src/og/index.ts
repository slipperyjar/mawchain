/**
 * OG image renderer for app Netlify Functions (P07 §2): satori → SVG → resvg → PNG, 1200×630.
 *
 * Node-only. Fonts are read from `@degen/ui/fonts/*.woff`; in a Netlify Function add them to the
 * bundle: `[functions] included_files = ["node_modules/@degen/ui/fonts/*.woff"]` (UNVERIFIED on
 * Netlify until the first app deploy, P09+).
 */
import { readFile } from 'node:fs/promises';
import type { ReactNode } from 'react';
import { MAW_OG, mawOgTemplate, type MawOgInput } from './maw';
import { OG_HEIGHT, OG_WIDTH, ogTemplate, type OgInput } from './template';

export {
  MAW_OG,
  flutedGlassSvg,
  mawAvatarSvg,
  mawOgTemplate,
  rippleMarkSvg,
  type FlutedOptions,
  type MawOgInput,
} from './maw';

export {
  OG_HEIGHT,
  OG_SPARK,
  OG_WIDTH,
  ogTemplate,
  ogText,
  sparkSvg,
  topoSvg,
  type OgInput,
  type OgStat,
} from './template';

export interface OgFont {
  name: string;
  data: ArrayBuffer | Buffer;
  weight: 400 | 500 | 600 | 700;
  style: 'normal';
}

const FONT_FILES: Array<[string, string, OgFont['weight']]> = [
  ['Barlow Semi Condensed', 'barlow-semi-condensed-latin-500-normal.woff', 500],
  ['Barlow Semi Condensed', 'barlow-semi-condensed-latin-700-normal.woff', 700],
  ['Chivo Mono', 'chivo-mono-latin-400-normal.woff', 400],
  ['Chivo Mono', 'chivo-mono-latin-500-normal.woff', 500],
  ['Saira Stencil One', 'saira-stencil-one-latin-400-normal.woff', 400],
  // MAW cards (og/maw.tsx)
  ['Geist', 'geist-sans-latin-400-normal.woff', 400],
  ['Geist', 'geist-sans-latin-600-normal.woff', 600],
  ['Geist Mono', 'geist-mono-latin-400-normal.woff', 400],
];

let fontCache: Promise<OgFont[]> | null = null;

/** Loads the OG fonts once per process (satori needs woff/ttf, not woff2). */
export function loadOgFonts(
  dir: URL = new URL('../../fonts/', import.meta.url),
): Promise<OgFont[]> {
  fontCache ??= Promise.all(
    FONT_FILES.map(async ([name, file, weight]) => ({
      name,
      weight,
      style: 'normal' as const,
      data: await readFile(new URL(file, dir)),
    })),
  );
  return fontCache;
}

/** Any satori element → SVG string. */
export async function renderSvg(
  element: ReactNode,
  size: { width: number; height: number },
  fonts?: OgFont[],
): Promise<string> {
  const { default: satori } = await import('satori');
  return satori(element, { ...size, fonts: fonts ?? (await loadOgFonts()) });
}

/** SVG string → PNG bytes at `width` px (resvg, no system fonts: text must already be outlines). */
export async function svgToPng(svg: string, width: number): Promise<Uint8Array> {
  const { Resvg } = await import('@resvg/resvg-js');
  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();
  return new Uint8Array(png);
}

export async function renderOgSvg(input: OgInput, fonts?: OgFont[]): Promise<string> {
  return renderSvg(ogTemplate(input), { width: OG_WIDTH, height: OG_HEIGHT }, fonts);
}

/** `renderOg({title, subtitle, insignia, stats})` → PNG bytes for `content-type: image/png`. */
export async function renderOg(input: OgInput, fonts?: OgFont[]): Promise<Uint8Array> {
  return svgToPng(await renderOgSvg(input, fonts), OG_WIDTH);
}

/** The MAW card (03 §11): fluted cyan glass, the rippled mark, ink type. PNG bytes, 1200×630. */
export async function renderMawOg(input: MawOgInput, fonts?: OgFont[]): Promise<Uint8Array> {
  const svg = await renderSvg(mawOgTemplate(input), MAW_OG, fonts);
  return svgToPng(svg, MAW_OG.width);
}
