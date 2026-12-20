/**
 * Serves the manual Keplr / Leap check page (test/manual/wallet-check.html) with esbuild.
 * The default port is the wallet app port of chain.json, which the localnet CORS allows.
 *
 *   pnpm --filter @degen/sdk wallet-check [-- --port 3001 --host 127.0.0.1]
 */
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { APP_PORTS } from '@degen/config';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: String(APP_PORTS.wallet) },
    host: { type: 'string', default: '127.0.0.1' },
  },
});

const dir = join(import.meta.dirname, '..', 'test', 'manual');
const ctx = await esbuild.context({
  entryPoints: { 'wallet-check': join(dir, 'wallet-check.ts') },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outdir: join(dir, 'dist'),
  sourcemap: true,
  logLevel: 'warning',
});
await ctx.watch();
const server = await ctx.serve({ servedir: dir, port: Number(values.port), host: values.host });
console.log(`SDK wallet check: http://localhost:${server.port}/wallet-check.html`);
console.log('Test accounts only. Stop with Ctrl+C.');
