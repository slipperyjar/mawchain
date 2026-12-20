/**
 * Records a localnet as a block fixture for the pipeline test: genesis, node status and the raw
 * RPC `block` + `block_results` of a height range, gzipped JSON.
 *
 *   pnpm --filter @degen/service-indexer fixtures:record -- --name e2e --to 40
 *   options: --rpc http://127.0.0.1:26657  --from 1  --to <height>  --name <file stem>
 *
 * Keys are TEST ONLY localnet keys; nothing secret ends up in the fixture (blocks are public).
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { CometRpc } from '../src/rpc.ts';

const arg = (name: string, def?: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};

async function main(): Promise<void> {
  const rpc = new CometRpc(arg('rpc', 'http://127.0.0.1:26657') as string, { retries: 2 });
  const status = await rpc.status();
  const from = Number(arg('from', '1'));
  const to = Number(arg('to', status.sync_info.latest_block_height));
  const name = arg('name', 'localnet') as string;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from)
    throw new Error('bad --from/--to');
  const genesis = await rpc.genesis();
  const blocks: Array<{ block: unknown; results: unknown }> = [];
  for (let h = from; h <= to; h++)
    blocks.push({ block: await rpc.block(h), results: await rpc.blockResults(h) });
  const fixture = {
    recordedAt: new Date().toISOString(),
    chainId: status.node_info.network,
    from,
    to,
    status,
    genesis,
    blocks,
  };
  const out = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    'test',
    'fixtures',
    `${name}.json.gz`,
  );
  const gz = gzipSync(Buffer.from(JSON.stringify(fixture)), { level: 9 });
  await writeFile(out, gz);
  process.stdout.write(`${out}: blocks ${from}..${to}, ${(gz.length / 1024).toFixed(0)} KB\n`);
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
