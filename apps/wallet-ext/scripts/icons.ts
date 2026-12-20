/**
 * Renders the wallet insignia (ammo pouch, 03 §4) into the extension icons and the web wallet
 * favicon: bone patch on mud, chem dot. `pnpm --filter @degen/wallet-ext icons`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { insigniaSvg } from '@degen/ui/insignia';
import { COLORS } from '@degen/ui/tokens';

export function iconSvg(size: number): string {
  const inner = insigniaSvg('wallet', { size: 20 }).replace('<svg ', '<svg x="2" y="2" ');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}">` +
    `<rect width="24" height="24" fill="${COLORS['mud-950']}"/>` +
    `<rect x="0.5" y="0.5" width="23" height="23" fill="none" stroke="${COLORS['line-strong']}"/>` +
    inner +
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
