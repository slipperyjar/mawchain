/**
 * Attester entry point: env → Postgres (schema `bridge`, migrations) → Degen operator key → external chains →
 * identity check against x/bridge params → loops by role (watch + sign + relay every POLL_MS, reconcile every
 * RECONCILE_MS) → metrics on METRICS_PORT (9467) → graceful shutdown.
 */
import { connect, createLogger, serveMetrics } from '@degen/service-shared';
import { migrateBridge, Store } from './db.ts';
import { createDegen } from './degen.ts';
import { loadAttesterEnv } from './env.ts';
import { createEvmChain } from './evm.ts';
import {
  every,
  newRelayState,
  monitorOnce,
  reconcileOnce,
  relayOnce,
  retryRejectionsOnce,
  signOnce,
  watchOnce,
  type Deps,
} from './loops.ts';
import { createBridgeMetrics } from './metrics.ts';
import type { ExternalChain } from './ports.ts';
import { createSolanaChain } from './solana.ts';

/** Period of the monitoring gauges (backlog, oldest pending, gas wallets). */
const MONITOR_MS = 30_000;

async function main(): Promise<void> {
  const env = loadAttesterEnv();
  const log = createLogger('bridge-attester', env.logLevel);
  const sql = connect(env.databaseUrl, { max: 5, appName: 'degen-bridge-attester' });
  const applied = await migrateBridge(sql);
  if (applied.length) log.info({ applied }, 'bridge migrations applied');

  const degen = createDegen(env);
  const chains: ExternalChain[] = [];
  for (const c of env.chains) {
    if (c.kind === 'evm') {
      chains.push(
        createEvmChain(c, {
          domain: env.domain,
          signerKey: env.evmKey,
          relayerKey: env.relayerEvmKey,
          guardianKey: env.guardian?.evmKey ?? null,
          logRange: env.evmLogRange,
        }),
      );
      if (c.startBlock === null)
        log.warn(
          { chain: c.id },
          `no BRIDGE_START_BLOCK_${c.id.toUpperCase().replace(/-/g, '_')}: a fresh cursor starts at the current safe head`,
        );
    } else {
      chains.push(
        await createSolanaChain(c, {
          domain: env.domain,
          seed: env.solanaSeed,
          relayerSecret: env.relayerSolanaSecret,
          guardianSecret: env.guardian?.solanaSecret ?? null,
          batch: 50,
        }),
      );
    }
  }

  // Identity: this operator must be an attester, with the same external signers as x/bridge params.
  const params = await degen.params();
  const index = params.attesters.findIndex((a) => a.operator === degen.address);
  const writes = env.roles.has('watch') || env.roles.has('sign') || env.roles.has('relay');
  if (index < 0 && writes) {
    throw new Error(
      `${degen.address} is not an attester in x/bridge params; only ATTESTER_ROLES=reconcile may run`,
    );
  }
  const me = index >= 0 ? params.attesters[index] : undefined;
  if (me && env.roles.has('sign')) {
    for (const c of chains) {
      const want = c.kind === 'evm' ? me.evmSigner : me.solanaSigner;
      if (c.signer !== want)
        throw new Error(
          `${c.id}: signer ${c.signer ?? 'none'} differs from x/bridge params (${want})`,
        );
    }
  }
  for (const c of env.chains) {
    const p = params.chains.find((x) => x.id === c.id);
    if (!p) log.warn({ chain: c.id }, 'chain is not in x/bridge params yet');
    else if (p.bridgeAddress !== c.bridgeAddress)
      throw new Error(
        `${c.id}: bridge address ${c.bridgeAddress} differs from x/bridge params (${p.bridgeAddress})`,
      );
  }

  const metrics = createBridgeMetrics();
  const store = new Store(sql, degen.address);
  const deps: Deps = { degen, chains, store, metrics, log };
  const relayState = newRelayState();
  const component = (name: string) => (e: unknown) => {
    metrics.errors.inc({ component: name });
    log.warn({ component: name, err: e instanceof Error ? e.message : String(e) }, 'loop error');
  };
  const perChain = (name: string, fn: (c: ExternalChain) => Promise<unknown>) => async () => {
    for (const c of chains) await fn(c).catch(component(`${name}:${c.id}`));
  };

  const stops: Array<() => void> = [];
  if (env.roles.has('watch'))
    stops.push(
      every(
        env.pollMs,
        perChain('watch', (c) => watchOnce(deps, c)),
        component('watch'),
      ),
    );
  if (env.roles.has('sign'))
    stops.push(
      every(
        env.pollMs,
        perChain('sign', (c) => signOnce(deps, c)),
        component('sign'),
      ),
    );
  if (env.roles.has('relay')) {
    stops.push(
      every(
        env.pollMs,
        perChain('relay', async (c) => {
          const p = await degen.params();
          const i = p.attesters.findIndex((a) => a.operator === degen.address);
          return relayOnce(deps, c, relayState, {
            index: Math.max(i, 0),
            count: Math.max(p.attesters.length, 1),
            graceMs: env.relayGraceMs,
          });
        }),
        component('relay'),
      ),
    );
  }
  if (env.roles.has('reconcile')) {
    stops.push(
      every(
        env.reconcileMs,
        async () => {
          await reconcileOnce(deps, { autoPause: env.autoPause });
          if (env.roles.has('watch')) await retryRejectionsOnce(deps);
        },
        component('reconcile'),
      ),
    );
  }
  // Backlog, oldest pending item and gas wallets: every instance exports its own (infra/monitoring alerts).
  stops.push(every(MONITOR_MS, () => monitorOnce(deps), component('monitor')));
  const metricsServer = serveMetrics(metrics.registry, env.metricsPort, log);
  log.info(
    {
      env: env.env,
      chainId: env.chainId,
      operator: degen.address,
      attesterIndex: index,
      roles: [...env.roles],
      chains: chains.map((c) => ({ id: c.id, signer: c.signer })),
      autoPause: env.autoPause,
    },
    'bridge attester started',
  );

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'shutting down');
    for (const s of stops) s();
    metricsServer?.close();
    await sql.end({ timeout: 5 });
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});
