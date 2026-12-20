/**
 * Writes the OpenAPI 3.1 document of the API without a database or Redis: the app is built with
 * lazy clients that never connect (no request is served).
 *
 *   pnpm --filter @degen/service-api openapi                    # → services/api/openapi.json
 *   pnpm --filter @degen/service-api openapi -- --out -         # → stdout
 *
 * The running API serves the same document at GET /v1/openapi.json.
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Redis } from 'ioredis';
import { connect, createLogger, loadApiEnv } from '@degen/service-shared';
import { buildApp } from '../src/app.ts';
import { createApiMetrics } from '../src/metrics.ts';
import { originChecker } from '../src/origin.ts';

// `pnpm run x -- --flag` forwards the `--` itself: drop it so the flags are parsed.
const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string', default: fileURLToPath(new URL('../openapi.json', import.meta.url)) },
  },
});

const env = loadApiEnv({
  ...process.env,
  // Never used for I/O here: postgres.js and ioredis (lazyConnect) connect on the first command.
  DATABASE_URL: 'postgres://openapi@127.0.0.1:1/openapi',
  REDIS_URL: 'redis://127.0.0.1:1/0',
});
const sql = connect(env.databaseUrl, { max: 1, appName: 'degen-openapi' });
const redis = new Redis(env.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0 });
const app = await buildApp({
  sql,
  redis,
  env,
  log: createLogger('openapi', 'warn'),
  metrics: createApiMetrics(),
  media: null,
  isAllowedOrigin: originChecker(env),
  fetch: globalThis.fetch,
});
await app.ready();
const spec = app.swagger() as { paths?: Record<string, unknown> };
const doc = `${JSON.stringify(spec, null, 2)}\n`;
await app.close();
await sql.end({ timeout: 0 });
redis.disconnect();

if (values.out === '-') process.stdout.write(doc);
else {
  await writeFile(values.out, doc);
  process.stderr.write(`wrote ${values.out} (${Object.keys(spec.paths ?? {}).length} paths)\n`);
}
