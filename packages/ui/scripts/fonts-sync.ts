import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Copies the latin-subset font files we self-host from the pinned @fontsource packages into
// packages/ui/fonts/. The files are committed, so apps and the OG renderer never hit a CDN.
// Re-run after bumping a @fontsource version: `pnpm --filter @degen/ui fonts:sync`.

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../fonts');

/** [fontsource package, file stem, formats] — woff2 for browsers, woff for satori/opentype.js. */
const FILES: Array<[string, string, Array<'woff2' | 'woff'>]> = [
  ['@fontsource/saira-stencil-one', 'saira-stencil-one-latin-400-normal', ['woff2', 'woff']],
  [
    '@fontsource/barlow-semi-condensed',
    'barlow-semi-condensed-latin-400-normal',
    ['woff2', 'woff'],
  ],
  [
    '@fontsource/barlow-semi-condensed',
    'barlow-semi-condensed-latin-500-normal',
    ['woff2', 'woff'],
  ],
  ['@fontsource/barlow-semi-condensed', 'barlow-semi-condensed-latin-600-normal', ['woff2']],
  [
    '@fontsource/barlow-semi-condensed',
    'barlow-semi-condensed-latin-700-normal',
    ['woff2', 'woff'],
  ],
  ['@fontsource/chivo-mono', 'chivo-mono-latin-400-normal', ['woff2', 'woff']],
  ['@fontsource/chivo-mono', 'chivo-mono-latin-500-normal', ['woff2', 'woff']],
  // MAW theme (03 §11): Geist for display and UI, Geist Mono for numbers and labels
  ['@fontsource/geist-sans', 'geist-sans-latin-400-normal', ['woff2', 'woff']],
  ['@fontsource/geist-sans', 'geist-sans-latin-500-normal', ['woff2']],
  ['@fontsource/geist-sans', 'geist-sans-latin-600-normal', ['woff2', 'woff']],
  ['@fontsource/geist-mono', 'geist-mono-latin-400-normal', ['woff2', 'woff']],
  ['@fontsource/geist-mono', 'geist-mono-latin-500-normal', ['woff2']],
];

mkdirSync(out, { recursive: true });
const licenses = new Map<string, string>();
for (const [pkg, stem, formats] of FILES) {
  const root = dirname(require.resolve(`${pkg}/package.json`));
  for (const ext of formats) {
    copyFileSync(join(root, 'files', `${stem}.${ext}`), join(out, `${stem}.${ext}`));
    console.log(`fonts/${stem}.${ext}`);
  }
  const version = (
    JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
  ).version;
  licenses.set(`${pkg}@${version}`, readFileSync(join(root, 'LICENSE'), 'utf8').trim());
}

const text = [...licenses].map(([id, body]) => `==== ${id} ====\n\n${body}\n`).join('\n');
writeFileSync(join(out, 'LICENSES.txt'), text);
console.log('fonts/LICENSES.txt');
