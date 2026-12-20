import raw from '../bridge.json' with { type: 'json' };
import { CHAIN } from './generated.ts';
import type { DegenEnv } from './generated.ts';
import { getEnv } from './env.ts';

/** External network kinds of the federated bridge (P14). */
export type BridgeChainKind = 'evm' | 'solana';

/** An external network of the bridge (`bridge.json`, 02 §12.4). */
export interface BridgeChain {
  /** Network id, the same as `ChainConfig.id` in x/bridge params: `base-sepolia`, `solana-devnet`. */
  id: string;
  kind: BridgeChainKind;
  name: string;
  /** EIP-155 chain id (EVM only). */
  evmChainId?: number;
  /** Blocks attesters wait on EVM; Solana uses the finalized commitment (0). */
  confirmations: number;
  blockTimeMs: number;
  rpc: string;
  /** Solana websocket endpoint. */
  ws?: string;
  /** Bridge contract (EIP-55) or program id (base58); null until deployed. */
  bridgeAddress: string | null;
  nativeSymbol: string;
  /** Explorer URL template with `{tx}`; null on local networks. */
  explorerTx: string | null;
  /** Explorer URL template with `{address}`; null on local networks. */
  explorerAddress: string | null;
  faucets: Array<{ label: string; url: string }>;
}

/** A bridged asset: the origin token and the limits mirrored in x/bridge params. */
export interface BridgeAsset {
  chain: string;
  /** Token contract (EIP-55; the zero address is native ETH) or SPL mint (base58; `11111111111111111111111111111111`, 32 zero bytes, is native SOL). */
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  minAmount: string;
  maxPerTx: string;
  dailyLimit: string;
}

export interface BridgeNetwork {
  chains: BridgeChain[];
  assets: BridgeAsset[];
}

export interface BridgeConfig {
  networks: Record<DegenEnv, BridgeNetwork>;
  unverified: string[];
}

/** The whole `bridge.json`. */
export const BRIDGE: BridgeConfig = raw as BridgeConfig;

/** Native asset sentinels (x/bridge `EVMNativeAsset`, `SolanaNativeAsset`). */
export const BRIDGE_NATIVE_ASSET: Record<BridgeChainKind, string> = {
  evm: '0x0000000000000000000000000000000000000000',
  solana: '11111111111111111111111111111111',
};

/**
 * Domain of every release payload: `<CODENAME>_BRIDGE_V1` (`DEGEN_BRIDGE_V1`, P14 §3). Derived from the
 * internal code name, so a public rebrand does not change deployed contracts.
 */
export const BRIDGE_RELEASE_DOMAIN = `${CHAIN.codename.toUpperCase()}_BRIDGE_V1`;

/** Bridge networks and assets of an environment (default: the current one). */
export function bridgeNetwork(env: DegenEnv = getEnv()): BridgeNetwork {
  return BRIDGE.networks[env];
}

/** The external network `id` of an environment, or null. */
export function bridgeChain(id: string, env: DegenEnv = getEnv()): BridgeChain | null {
  return bridgeNetwork(env).chains.find((c) => c.id === id) ?? null;
}

/** Explorer link of a transaction on an external network, or null when it has no explorer. */
export function bridgeExplorerTx(chain: BridgeChain, tx: string): string | null {
  return chain.explorerTx ? chain.explorerTx.replace('{tx}', encodeURIComponent(tx)) : null;
}

/** Explorer link of an address on an external network, or null when it has no explorer. */
export function bridgeExplorerAddress(chain: BridgeChain, address: string): string | null {
  return chain.explorerAddress
    ? chain.explorerAddress.replace('{address}', encodeURIComponent(address))
    : null;
}
