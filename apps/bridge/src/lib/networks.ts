/**
 * Networks and assets of the bridge for the current environment (`bridge.json`, 02 §12.4). Degen is
 * one side of every transfer: deposits go external → Degen, withdrawals Degen → external.
 */
import {
  BRAND,
  BRIDGE_NATIVE_ASSET,
  CHAIN,
  bridgeNetwork,
  type BridgeAsset,
  type BridgeChain,
} from '@degen/config';
import { bridgeTA } from '@degen/sdk/ta';

/** Id of the Degen side in links and forms (`?to=degen`, 02 §8). */
export const DEGEN_ID: string = CHAIN.codename;
export const DEGEN_NAME: string = BRAND.short;

export type Direction = 'in' | 'out';

/** Everything the form needs about one bridged asset. */
export interface AssetInfo extends BridgeAsset {
  /** wrapped token on Degen */
  ta: string;
  denom: string;
  native: boolean;
  /** stable key: `{chain}:{address}` */
  key: string;
}

export function externalChains(): BridgeChain[] {
  return bridgeNetwork().chains;
}

export function chainById(id: string | null | undefined): BridgeChain | null {
  if (!id) return null;
  return externalChains().find((c) => c.id === id) ?? null;
}

export function isNativeAsset(chain: BridgeChain, address: string): boolean {
  return address === BRIDGE_NATIVE_ASSET[chain.kind];
}

const infoCache = new Map<string, AssetInfo>();

/** The bridged assets of an external network, in `bridge.json` order. */
export function assetsOf(chainId: string): AssetInfo[] {
  const chain = chainById(chainId);
  if (!chain) return [];
  return bridgeNetwork()
    .assets.filter((a) => a.chain === chainId)
    .map((a) => {
      const key = `${a.chain}:${a.address}`;
      let info = infoCache.get(key);
      if (!info) {
        const ta = bridgeTA(a.chain, a.address);
        info = { ...a, ta, denom: `t/${ta}`, native: isNativeAsset(chain, a.address), key };
        infoCache.set(key, info);
      }
      return info;
    });
}

/** Finds an asset by symbol (case-insensitive, the link form) or by origin address. */
export function findAsset(
  chainId: string,
  symbolOrAddress: string | null | undefined,
): AssetInfo | null {
  if (!symbolOrAddress) return null;
  const list = assetsOf(chainId);
  const s = symbolOrAddress.trim();
  return (
    list.find((a) => a.address === s) ??
    list.find((a) => a.symbol.toLowerCase() === s.toLowerCase()) ??
    null
  );
}

/** The asset whose wrapped token on Degen is `ta` (or `t/{ta}`), with its network. */
export function assetByTA(ta: string): AssetInfo | null {
  const id = ta.startsWith('t/') ? ta.slice(2) : ta;
  for (const c of externalChains()) {
    const hit = assetsOf(c.id).find((a) => a.ta === id);
    if (hit) return hit;
  }
  return null;
}

/** Human name of a side: the Degen brand or the external network name. */
export function sideName(id: string): string {
  if (id === DEGEN_ID) return DEGEN_NAME;
  return chainById(id)?.name ?? id;
}
