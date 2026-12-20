/**
 * Endpoints and attester environments of the stand. Two runtimes share them:
 *   compose  (default) docker compose: every node and attester in a container (docker-compose.yml)
 *   process  local processes: degend (chain/build), anvil, solana-test-validator (binary or the
 *            Anchor image), attesters with tsx, Postgres from STAND_DATABASE_URL
 * Host ports are the localnet defaults of @degen/config and bridge.json, so the bridge app in
 * development mode (`pnpm --filter @degen/bridge dev`) talks to the stand as is.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bridgeNetwork, endpoints } from '@degen/config';
import { getNetwork, type Network } from '@degen/sdk';
import { ATTESTERS, GUARDIAN, hex, solanaSecret, type AttesterKeys } from './keys.ts';

export const STAND_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const REPO_ROOT = join(STAND_DIR, '..', '..');
export const STATE_DIR = join(STAND_DIR, '.stand');

export type Runtime = 'compose' | 'process';

export interface StandEndpoints {
  evmRpc: string;
  solanaRpc: string;
  solanaWs: string;
  degenNetwork: Network;
  databaseUrl: string;
  metrics: string[];
}

/** First metrics port of the attesters on the host (9471, 9472, 9473). */
export const METRICS_BASE = 9471;

/** The compose Postgres on the host (a port apart from the localnet stack's 5432). */
export const COMPOSE_PG_URL = 'postgres://degen:degen@127.0.0.1:55432/bridge';

export function runtime(env = process.env): Runtime {
  const r = env.STAND_RUNTIME ?? 'compose';
  if (r !== 'compose' && r !== 'process')
    throw new Error(`STAND_RUNTIME must be compose or process, got ${r}`);
  return r;
}

export function hostEndpoints(env = process.env): StandEndpoints {
  const net = bridgeNetwork('local');
  const evm = net.chains.find((c) => c.kind === 'evm');
  const solana = net.chains.find((c) => c.kind === 'solana');
  if (!evm || !solana) throw new Error('bridge.json local needs one EVM and one Solana network');
  return {
    evmRpc: evm.rpc,
    solanaRpc: solana.rpc,
    solanaWs:
      solana.ws ??
      solana.rpc.replace(/^http/, 'ws').replace(/:(\d+)$/, (_, p) => `:${Number(p) + 1}`),
    degenNetwork: getNetwork('local'),
    databaseUrl: env.STAND_DATABASE_URL ?? COMPOSE_PG_URL,
    metrics: ATTESTERS.map((_, i) => `http://127.0.0.1:${METRICS_BASE + i}/metrics`),
  };
}

const key = (id: string) => id.toUpperCase().replace(/-/g, '_');

/**
 * Env of attester `a` (1-based). Attester 1 also holds the guardian keys and auto-pauses; the
 * reconcile period is short so the circuit-breaker scenario finishes quickly.
 */
export function attesterEnv(
  a: AttesterKeys,
  rt: Runtime,
  env = process.env,
): Record<string, string> {
  const net = bridgeNetwork('local');
  const evm = net.chains.find((c) => c.kind === 'evm');
  const solana = net.chains.find((c) => c.kind === 'solana');
  if (!evm || !solana) throw new Error('bridge.json local needs one EVM and one Solana network');
  const local = endpoints('local');
  const inCompose = rt === 'compose';
  const out: Record<string, string> = {
    DEGEN_ENV: 'local',
    DATABASE_URL: inCompose
      ? 'postgres://degen:degen@postgres:5432/bridge'
      : hostEndpoints(env).databaseUrl,
    ATTESTER_MNEMONIC: a.mnemonic,
    ATTESTER_EVM_KEY: a.evmKey,
    ATTESTER_SOLANA_SEED: hex(a.solanaSeed),
    RELAYER_EVM_KEY: a.relayerEvmKey,
    RELAYER_SOLANA_SECRET: JSON.stringify(Array.from(solanaSecret(a.relayerSolanaSeed))),
    RPC_URL: inCompose ? 'http://degend:26657' : local.rpc,
    REST_URL: inCompose ? 'http://degend:1317' : local.rest,
    [`BRIDGE_RPC_${key(evm.id)}`]: inCompose ? 'http://anvil:8545' : evm.rpc,
    [`BRIDGE_RPC_${key(solana.id)}`]: inCompose ? 'http://solana:8899' : solana.rpc,
    [`BRIDGE_WS_${key(solana.id)}`]: inCompose ? 'ws://solana:8900' : (solana.ws ?? ''),
    METRICS_PORT: String(inCompose ? 9467 : METRICS_BASE + a.index - 1),
    POLL_MS: '1000',
    RELAY_GRACE_MS: '5000',
    RECONCILE_MS: '5000',
    LOG_LEVEL: env.STAND_LOG_LEVEL ?? 'info',
  };
  if (a.index === 1) {
    out.AUTO_PAUSE = 'true';
    out.GUARDIAN_MNEMONIC = GUARDIAN.mnemonic;
    out.GUARDIAN_EVM_KEY = GUARDIAN.evmKey;
    out.GUARDIAN_SOLANA_SECRET = JSON.stringify(Array.from(solanaSecret(GUARDIAN.solanaSeed)));
  }
  return out;
}
