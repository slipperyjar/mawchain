/**
 * Indexer entry point.
 *   run        migrations, then ingester + stats + NFT metadata + validators + maintenance
 *   migrate    apply migrations and exit
 *   reconcile  compare the DB with chain REST at the indexer height; exit 1 on any mismatch
 *              (`--sample N` checks N random addresses and NFTs instead of all)
 */
import {
  connect,
  connectRedis,
  createLogger,
  loadIndexerEnv,
  migrate,
  serveMetrics,
} from '@degen/service-shared';
import { FatalIngestError, Ingester } from './ingest.ts';
import { Maintenance } from './maintenance.ts';
import { MetadataWorker } from './metadata.ts';
import { createIndexerMetrics } from './metrics.ts';
import { runReconcile } from './reconcile.ts';
import { CometRpc } from './rpc.ts';
import { setUrlPolicy } from './safe-fetch.ts';
import { StatsWorker } from './stats.ts';
import { ValidatorsPoller } from './validators.ts';

async function main(): Promise<number> {
  const cmd = process.argv[2] ?? 'run';
  const env = loadIndexerEnv();
  const log = createLogger('indexer', env.logLevel);
  const sql = connect(env.databaseUrl, {
    max: cmd === 'reconcile' ? 4 : 12,
    appName: `degen-indexer-${cmd}`,
  });

  if (cmd === 'migrate') {
    const applied = await migrate(sql);
    log.info({ applied }, 'migrations applied');
    await sql.end();
    return 0;
  }

  if (cmd === 'reconcile') {
    const i = process.argv.indexOf('--sample');
    const sample = i > 0 ? Number(process.argv[i + 1]) : 0;
    const report = await runReconcile({
      sql,
      restUrl: env.restUrl,
      log,
      sample: Number.isInteger(sample) ? sample : 0,
    });
    await sql.end();
    for (const m of report.mismatches.slice(0, 200)) log.error(m, 'mismatch');
    log.info(
      { height: report.height, checked: report.checked, mismatches: report.mismatches.length },
      'reconcile done',
    );
    process.stdout.write(
      `${JSON.stringify({ height: report.height, checked: report.checked, mismatches: report.mismatches.length })}\n`,
    );
    return report.mismatches.length === 0 ? 0 : 1;
  }

  if (cmd !== 'run') {
    log.error({ cmd }, 'unknown command (run | migrate | reconcile)');
    return 2;
  }

  const applied = await migrate(sql);
  if (applied.length) log.info({ applied }, 'migrations applied');
  const redis = connectRedis(env.redisUrl, 'degen-indexer');
  const metrics = createIndexerMetrics();
  const metricsServer = serveMetrics(metrics.registry, env.metricsPort, log);
  const rpc = new CometRpc(env.rpcUrl);

  setUrlPolicy({
    ipfsGateway: env.ipfsGateway,
    allowPrivate: env.metadataAllowPrivate,
    aliases: env.metadataUrlAliases,
  });
  const metadata = new MetadataWorker({
    sql,
    redis,
    log: log.child({ worker: 'metadata' }),
    metrics,
    ipfsGateway: env.ipfsGateway,
    allowPrivate: env.metadataAllowPrivate,
    aliases: env.metadataUrlAliases,
  });
  const ingester = new Ingester({
    sql,
    redis,
    rpc,
    env,
    log: log.child({ worker: 'ingest' }),
    metrics,
    onMetadataQueued: () => metadata.wake(),
  });
  const stats = new StatsWorker({
    sql,
    redis,
    log: log.child({ worker: 'stats' }),
    metrics,
    intervalMs: env.statsIntervalMs,
  });
  const validators = new ValidatorsPoller({
    sql,
    redis,
    restUrl: env.restUrl,
    log: log.child({ worker: 'validators' }),
  });
  const maintenance = new Maintenance({ sql, redis, log: log.child({ worker: 'maintenance' }) });

  let stopping = false;
  const shutdown = async (code: number) => {
    if (stopping) return;
    stopping = true;
    log.info('shutting down');
    ingester.stop();
    stats.stop();
    metadata.stop();
    validators.stop();
    maintenance.stop();
    metricsServer?.close();
    await new Promise((r) => setTimeout(r, 500));
    await Promise.allSettled([sql.end({ timeout: 5 }), redis.quit()]);
    process.exit(code);
  };
  process.on('SIGTERM', () => void shutdown(0));
  process.on('SIGINT', () => void shutdown(0));

  const start = await ingester.init();
  log.info({ start, chainId: env.chainId, rpc: env.rpcUrl }, 'indexer starting');
  validators.start();
  stats.start();
  metadata.start();
  maintenance.start();
  try {
    await ingester.run(start);
  } catch (e) {
    log.fatal(
      { err: (e as Error).message },
      e instanceof FatalIngestError ? 'fatal ingest error' : 'ingester crashed',
    );
    await shutdown(1);
    return 1;
  }
  await shutdown(0);
  return 0;
}

main().then(
  (code) => {
    if (code !== 0) process.exit(code);
  },
  (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    process.exit(1);
  },
);
