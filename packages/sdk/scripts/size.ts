/**
 * Browser bundle size report (P05 §3): bundles entries with esbuild for the browser (minified,
 * every dependency inlined, nothing tree-shaken from the entry's own exports) and prints raw and
 * gzip sizes. Fails if `core` exceeds its 60 KB gzip budget. `--json` prints machine-readable output.
 */
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KB = 1024;
const CORE_BUDGET = 60 * KB;

const ENTRIES: Array<{ name: string; file: string; note: string }> = [
  {
    name: 'core',
    file: 'src/core.ts',
    note: 'config, address, emoji, ta, amount, math, merkle, names, links, memo, errors, api, ws',
  },
  {
    name: 'decode',
    file: 'src/decode/index.ts',
    note: 'decodeMsg for every registry type (protobuf codecs)',
  },
  { name: 'msgs', file: 'src/msgs/index.ts', note: 'typed msg builders + zod/mini validation' },
  { name: 'router', file: 'src/router.ts', note: 'quotes + msgs' },
  { name: 'auth', file: 'src/auth.ts', note: 'ADR-036 sign-in (secp256k1)' },
  { name: 'crypto', file: 'src/crypto.ts', note: 'encryptSecret/decryptSecret' },
  {
    name: 'wallet',
    file: 'src/wallet/index.ts',
    note: 'wallet adapters + TxManager + CosmJS signing',
  },
  { name: 'full', file: 'src/index.ts', note: 'everything' },
];

interface Row {
  name: string;
  raw: number;
  gzip: number;
  note: string;
}

async function measure(file: string): Promise<{ raw: number; gzip: number }> {
  const res = await build({
    entryPoints: [join(root, file)],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    write: false,
    logLevel: 'silent',
    conditions: ['browser', 'import', 'default'],
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const code = res.outputFiles[0]?.contents ?? new Uint8Array();
  return { raw: code.length, gzip: gzipSync(code, { level: 9 }).length };
}

const rows: Row[] = [];
for (const e of ENTRIES) rows.push({ name: e.name, note: e.note, ...(await measure(e.file)) });

const fmt = (n: number) => `${(n / KB).toFixed(1)} KB`;
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.log('| entry | minified | gzip | contents |\n|---|---:|---:|---|');
  for (const r of rows)
    console.log(`| \`${r.name}\` | ${fmt(r.raw)} | ${fmt(r.gzip)} | ${r.note} |`);
}
const core = rows.find((r) => r.name === 'core');
if (!core || core.gzip > CORE_BUDGET) {
  console.error(`core is ${core ? fmt(core.gzip) : 'missing'} gzip, budget ${fmt(CORE_BUDGET)}`);
  process.exit(1);
}
