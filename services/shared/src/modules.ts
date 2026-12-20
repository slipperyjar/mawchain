/**
 * Module accounts (01 §2.5): address = bech32(sha256(name)[:20]) like x/auth NewModuleAddress.
 * They are excluded from holders, top-10, makers and risk metrics (`address_meta.is_module`).
 */
import { BECH32 } from '@degen/config';
import { toBech32 } from '@degen/sdk/address';
import { sha256 } from '@noble/hashes/sha2.js';

/** Standard SDK module accounts registered by the app plus the protocol accounts of 01 §2.5. */
export const MODULE_ACCOUNTS = [
  'fee_collector',
  'distribution',
  'mint',
  'bonded_tokens_pool',
  'not_bonded_tokens_pool',
  'gov',
  'transfer',
  'nft',
  'token',
  'launchpad',
  'amm',
  'names',
  'nftlaunch',
  'nftmarket',
  'bridge',
  'treasury',
  'burn',
] as const;
export type ModuleName = (typeof MODULE_ACCOUNTS)[number];

export function moduleAddress(name: string): string {
  return toBech32(sha256(new TextEncoder().encode(name)).slice(0, 20), BECH32.accAddr);
}

export const MODULE_ADDRESS: Record<ModuleName, string> = Object.fromEntries(
  MODULE_ACCOUNTS.map((n) => [n, moduleAddress(n)]),
) as Record<ModuleName, string>;

const BY_ADDRESS = new Map<string, ModuleName>(MODULE_ACCOUNTS.map((n) => [MODULE_ADDRESS[n], n]));

export const isModuleAddress = (address: string): boolean => BY_ADDRESS.has(address);
export const moduleNameOf = (address: string): ModuleName | null => BY_ADDRESS.get(address) ?? null;
