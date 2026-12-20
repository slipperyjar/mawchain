/**
 * Faucet entry point: env → Postgres (schema `faucet`, migrations) → optional Redis (session
 * revocation list of the API) → hot wallet → HTTP API on PORT (8090) → batch sender → metrics on
 * METRICS_PORT (9466) → graceful shutdown (stop the sender, drain requests, close connections).
 */
import {
  connect,
  connectRedis,
  createLogger,
  originChecker,
  serveMetrics,
  type Redis,
} from '@degen/service-shared';
import { buildApp } from './app.ts';
import { createChain } from './chain.ts';
import { migrateFaucet } from './db.ts';
import { loadFaucetEnv } from './env.ts';
import { createIdentity } from './identity.ts';
import { createFaucetMetrics } from './metrics.ts';
import { Sender, newState } from './sender.ts';
import { createTurnstile } from './turnstile.ts';

async function main(): Promise<void> {
  const env = loadFaucetEnv();
  const log = createLogger('faucet', env.logLevel);
  const sql = connect(env.databaseUrl, { max: 10, appName: 'degen-faucet' });
  const applied = await migrateFaucet(sql);
  if (applied.length) log.info({ applied }, 'faucet migrations applied');
  const redis: Redis | null = env.redisUrl ? connectRedis(env.redisUrl, 'degen-faucet') : null;
  if (!redis)
    log.warn('REDIS_URL is not set: sessions revoked by logout stay valid here until they expire');
  if (env.missing.length)
    log.warn({ missing: env.missing }, 'faucet env missing: claims answer 503 NOT_CONFIGURED');
  if (env.mockX) log.warn('FAUCET_MOCK_X is on: X linking is simulated (localnet test flag)');
  if (!env.turnstileSecret) log.warn('Turnstile is off (localnet only)');

  const metrics = createFaucetMetrics();
  const state = newState();
  const sender = env.mnemonic
    ? new Sender({ sql, chain: createChain(env), env, metrics, log, state })
    : null;
  const app = await buildApp({
    sql,
    env,
    log,
    metrics,
    state,
    identity: createIdentity(env, { redis, log }),
    captcha: createTurnstile(env.turnstileSecret),
    isAllowedOrigin: originChecker(env),
  });
  await app.listen({ port: env.port, host: env.host });
  const stopSender = sender?.start() ?? (() => undefined);
  const metricsServer = serveMetrics(metrics.registry, env.metricsPort, log);
  log.info(
    {
      port: env.port,
      env: env.env,
      chainId: env.chainId,
      faucet: state.faucetAddress,
      amount: env.amount.toString(),
    },
    'faucet listening',
  );

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'shutting down');
    stopSender();
    await app.close();
    metricsServer?.close();
    await Promise.allSettled([sql.end({ timeout: 5 }), redis?.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});
