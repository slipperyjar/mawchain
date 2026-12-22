/**
 * API entry point: Fastify REST (`/v1/*`), the WS hub (`/v1/ws`), Prometheus metrics on
 * METRICS_PORT, the hourly orphan-media cron and a graceful shutdown (stop accepting, close WS
 * clients with 1001, drain requests, close DB and Redis). `API_ROLE` splits REST (`rest`, with the
 * cron) from the hub (`ws`) into separate processes; `all` runs both.
 */
import {
  connect,
  connectRedis,
  createLogger,
  loadApiEnv,
  serveMetrics,
} from '@degen/service-shared';
import { buildApp } from './app.ts';
import type { Deps } from './context.ts';
import { createMediaStore } from './media.ts';
import { startMediaCron } from './media-cron.ts';
import { createApiMetrics } from './metrics.ts';
import { originChecker } from './origin.ts';
import { attachWsHub } from './ws.ts';

async function main(): Promise<void> {
  const env = loadApiEnv();
  const log = createLogger('api', env.logLevel);
  const sql = connect(env.databaseUrl, { max: 20, appName: 'degen-api' });
  const redis = connectRedis(env.redisUrl, 'degen-api');
  const metrics = createApiMetrics();
  const deps: Deps = {
    sql,
    redis,
    env,
    log,
    metrics,
    media: createMediaStore(env),
    isAllowedOrigin: originChecker(env),
    fetch: globalThis.fetch,
  };
  if (env.missing.length)
    log.warn(
      { missing: env.missing },
      'optional env missing: the features that need it answer 503',
    );

  const app = await buildApp(deps);
  await app.listen({ port: env.port, host: env.host });
  // Without a hub, Node destroys the socket of any upgrade request.
  const hub = env.role === 'rest' ? null : attachWsHub(app.server, deps);
  const metricsServer = serveMetrics(metrics.registry, env.metricsPort, log);
  const stopCron = env.role === 'ws' ? () => undefined : startMediaCron(deps);
  log.info(
    {
      role: env.role,
      port: env.port,
      env: env.env,
      chainId: env.chainId,
      media: deps.media?.kind ?? 'off',
    },
    'api listening',
  );

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'shutting down');
    stopCron();
    await hub?.close();
    await app.close();
    metricsServer?.close();
    await Promise.allSettled([sql.end({ timeout: 5 }), redis.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});
