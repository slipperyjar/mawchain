/**
 * Renders the MAW mark (03 §11.3) into the extension icons and the web wallet favicon: the ink
 * mark on a rounded cyan tile lit from the top right, with white ripples from 128 px up (the brand
 * avatar). `pnpm --filter @degen/wallet-ext icons`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { MARK, rippleRings, rippleSvg } from '@degen/ui/brand';
import { MAW_COLORS } from '@degen/ui/tokens';

export function iconSvg(size: number): string {
  // Small icons need a bigger mark and no rings to stay legible in the toolbar.
  const scale = size <= 16 ? 0.7 : size <= 32 ? 0.62 : 0.5;
  const rings =
    size >= 128
      ? rippleSvg({
          id: 'icon-ripple',
          rings: rippleRings({ count: 9, start: 14, step: 19, from: 0.85, to: 0.12 }),
          width: 5,
          color: MAW_COLORS.white,
          scale: scale * MARK.scale,
        })
      : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200" width="${size}" height="${size}">` +
    `<defs>` +
    `<linearGradient id="icon-bg" x1="0" y1="1" x2="1" y2="0">` +
    `<stop offset="0" stop-color="${MAW_COLORS['cyan-deep']}"/>` +
    `<stop offset="0.55" stop-color="${MAW_COLORS.page}"/>` +
    `<stop offset="1" stop-color="${MAW_COLORS['cyan-hi']}"/>` +
    `</linearGradient>` +
    `<radialGradient id="icon-light" cx="0.78" cy="0.18" r="0.6">` +
    `<stop offset="0" stop-color="${MAW_COLORS.white}" stop-opacity="0.55"/>` +
    `<stop offset="1" stop-color="${MAW_COLORS.white}" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<clipPath id="icon-tile"><rect x="-100" y="-100" width="200" height="200" rx="44"/></clipPath>` +
    `</defs>` +
    `<g clip-path="url(#icon-tile)">` +
    `<rect x="-100" y="-100" width="200" height="200" fill="url(#icon-bg)"/>` +
    `<rect x="-100" y="-100" width="200" height="200" fill="url(#icon-light)"/>` +
    rings +
    `</g>` +
    `<path fill="${MAW_COLORS.ink}" transform="scale(${scale * MARK.scale})" d="${MARK.path}"/>` +
    `</svg>`
  );
}

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

function main(): void {
  mkdirSync(here('../public/icon'), { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const png = new Resvg(iconSvg(size), { fitTo: { mode: 'width', value: size } })
      .render()
      .asPng();
    writeFileSync(here(`../public/icon/${size}.png`), png);
  }
  const web = here('../../wallet-web/public');
  mkdirSync(web, { recursive: true });
  writeFileSync(`${web}/favicon.svg`, iconSvg(32));
  writeFileSync(
    `${web}/icon-192.png`,
    new Resvg(iconSvg(192), { fitTo: { mode: 'width', value: 192 } }).render().asPng(),
  );
  console.log('wallet icons written');
}

main();
