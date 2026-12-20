/**
 * Generated inputs of the docs build (all git-ignored), refreshed before `astro dev` / `astro build`:
 *
 * - `src/content/docs/validators/run-a-validator.md` from `infra/public/RUN_A_VALIDATOR.md` (P04 owns
 *   the text; its `<rpc>`-style placeholders become config placeholders);
 * - `src/generated/openapi.json`: the Indexer API OpenAPI document (P06) without admin and internal
 *   routes, pointed at the API of the documented network;
 * - `public/reference/sdk/` + `src/generated/sdk-typedoc.json`: Typedoc of `@degen/sdk` (P05);
 * - `public/favicon.*`, `public/apple-touch-icon.png` from `brand/export/` (P07).
 *
 *   tsx scripts/sync.ts            # everything
 *   tsx scripts/sync.ts --fast     # skip OpenAPI and Typedoc when their output already exists
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docsEnv } from '../src/lib/cfg.ts';
import { publicOpenApi } from '../src/lib/openapi.ts';
import { validatorPage } from '../src/lib/validator-page.ts';

const app = fileURLToPath(new URL('..', import.meta.url));
const repo = join(app, '..', '..');
const fast = process.argv.includes('--fast');
const env = docsEnv();

function write(rel: string, content: string) {
  const file = join(app, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  console.log(`sync: wrote ${rel}`);
}

// 1. Run a validator (single source: infra/public/RUN_A_VALIDATOR.md)
write(
  'src/content/docs/validators/run-a-validator.md',
  validatorPage(readFileSync(join(repo, 'infra/public/RUN_A_VALIDATOR.md'), 'utf8')),
);

// 2. Brand files
for (const f of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png']) {
  mkdirSync(join(app, 'public'), { recursive: true });
  copyFileSync(join(repo, 'brand/export', f), join(app, 'public', f));
}
console.log('sync: copied favicons from brand/export');

// 3. OpenAPI of the Indexer API (generated once in --fast mode; servers always follow DEGEN_ENV)
const raw = join(app, 'src/generated/openapi.raw.json');
if (!(fast && existsSync(raw))) {
  mkdirSync(dirname(raw), { recursive: true });
  execFileSync('pnpm', ['--filter', '@degen/service-api', 'run', 'openapi', '--', '--out', raw], {
    cwd: repo,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}
write(
  'src/generated/openapi.json',
  `${JSON.stringify(publicOpenApi(readFileSync(raw, 'utf8'), env), null, 2)}\n`,
);

// 4. Typedoc of @degen/sdk (outputs configured in packages/sdk/typedoc.json)
if (!(fast && existsSync(join(app, 'public/reference/sdk/index.html')))) {
  execFileSync('pnpm', ['--filter', '@degen/sdk', 'run', 'docs'], {
    cwd: repo,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  console.log('sync: built Typedoc into public/reference/sdk/');
}
