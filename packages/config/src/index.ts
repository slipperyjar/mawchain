export * from './generated.ts';
export { envForMode, getEnv, parseEnv } from './env.ts';
export { APP_DIRS } from './apps.ts';

import { APP_URLS, ENDPOINTS, HD_PATH_TEMPLATE, KEPLR_CHAIN_INFO } from './generated.ts';
import type { AppName, DegenEnv } from './generated.ts';
import { getEnv } from './env.ts';

/** Chain + API endpoints of the given (default: current) environment. */
export function endpoints(env: DegenEnv = getEnv()): (typeof ENDPOINTS)[DegenEnv] {
  return ENDPOINTS[env];
}

/** Public URL of an app in the given (default: current) environment. */
export function appUrl(app: AppName, env: DegenEnv = getEnv()): string {
  return APP_URLS[env][app];
}

/** Keplr/Leap chain info of the given (default: current) environment. */
export function chainInfo(env: DegenEnv = getEnv()): (typeof KEPLR_CHAIN_INFO)[DegenEnv] {
  return KEPLR_CHAIN_INFO[env];
}

/** BIP44 derivation path for an account index (01 §2.2). */
export function hdPath(index = 0): string {
  if (!Number.isInteger(index) || index < 0 || index >= 2 ** 31) {
    throw new RangeError(`account index must be an integer in [0, 2^31), got ${index}`);
  }
  return HD_PATH_TEMPLATE.replace('{index}', String(index));
}

export {
  BRIDGE,
  BRIDGE_NATIVE_ASSET,
  BRIDGE_RELEASE_DOMAIN,
  bridgeChain,
  bridgeExplorerAddress,
  bridgeExplorerTx,
  bridgeNetwork,
} from './bridge.ts';
export type {
  BridgeAsset,
  BridgeChain,
  BridgeChainKind,
  BridgeConfig,
  BridgeNetwork,
} from './bridge.ts';
