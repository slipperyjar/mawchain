/**
 * Network configuration: re-export of @degen/config plus `getNetwork(env)`, the resolved endpoints
 * every SDK client takes. Never hardcode a network parameter: everything comes from chain.json.
 */
export * from '@degen/config';
import { BECH32, CHAIN, DENOM, ENDPOINTS, GAS_PRICE, chainInfo, getEnv } from '@degen/config';
import type { DegenEnv } from '@degen/config';

export interface Network {
  env: DegenEnv;
  chainId: string;
  /** CometBFT RPC (HTTP) */
  rpc: string;
  /** CometBFT RPC websocket */
  rpcWs: string;
  /** Cosmos REST (gRPC-gateway) */
  rest: string;
  /** Indexer API base URL including the version prefix: `https://api.{DOMAIN}/v1` (02 §3) */
  api: string;
  /** Indexer API websocket: `wss://api.{DOMAIN}/v1/ws` (02 §4) */
  apiWs: string;
  bech32Prefix: string;
  denom: { base: string; display: string; exponent: number };
  gasPrice: { amount: string; denom: string };
  codename: string;
  chainInfo: ReturnType<typeof chainInfo>;
}

export type NetworkOverrides = Partial<Pick<Network, 'rpc' | 'rpcWs' | 'rest' | 'api' | 'apiWs'>>;

const trimSlash = (s: string): string => s.replace(/\/+$/, '');

/** Endpoints and chain parameters of an environment (default: the current one, see getEnv). */
export function getNetwork(env: DegenEnv = getEnv(), overrides: NetworkOverrides = {}): Network {
  const e = ENDPOINTS[env];
  return {
    env,
    chainId: e.chainId,
    rpc: trimSlash(overrides.rpc ?? e.rpc),
    rpcWs: overrides.rpcWs ?? e.rpcWs,
    rest: trimSlash(overrides.rest ?? e.rest),
    api: trimSlash(overrides.api ?? `${e.api}/v1`),
    apiWs: overrides.apiWs ?? e.apiWs,
    bech32Prefix: BECH32.accAddr,
    denom: { ...DENOM },
    gasPrice: { ...GAS_PRICE },
    codename: CHAIN.codename,
    chainInfo: chainInfo(env),
  };
}

/** Accepts a Network, an env name or nothing (current env). */
export function resolveNetwork(network?: Network | DegenEnv): Network {
  if (network === undefined) return getNetwork();
  return typeof network === 'string' ? getNetwork(network) : network;
}
