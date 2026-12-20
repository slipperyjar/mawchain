/**
 * Production bundle of a service (P06 §5): one ESM file `services/<svc>/dist/main.js` with every
 * workspace package and dependency inlined, except native modules (`sharp`), which the Docker image
 * installs next to it. Migrations are read from DEGEN_MIGRATIONS_DIR (set by the Dockerfile).
 *
 *   pnpm --filter @degen/service-api build        # → services/api/dist/main.js
 *   pnpm --filter @degen/service-indexer build    # → services/indexer/dist/main.js
 *   pnpm --filter @degen/service-faucet build     # → services/faucet/dist/main.js
 *   pnpm --filter @degen/service-bridge-attester build # → services/bridge-attester/dist/main.js
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const SERVICES = ['indexer', 'api', 'faucet', 'bridge-attester'] as const;
const svc = process.argv[2] as (typeof SERVICES)[number];
if (!SERVICES.includes(svc)) {
  process.stderr.write(`usage: bundle.ts <${SERVICES.join('|')}>\n`);
  process.exit(2);
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', svc);

await build({
  entryPoints: [join(root, 'src', 'main.ts')],
  outfile: join(root, 'dist', 'main.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['sharp'],
  // CJS dependencies call require(); give the ESM bundle one.
  banner: {
    js: "import { createRequire as __degenRequire } from 'node:module'; const require = __degenRequire(import.meta.url);",
  },
  sourcemap: 'linked',
  legalComments: 'none',
  logLevel: 'info',
  metafile: false,
});
