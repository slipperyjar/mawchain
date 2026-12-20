/**
 * Verified names (P16 §3: lookalikes of verified names get a warning). The list is curated here
 * until the indexer exposes one: the network codename, every app id and the service words people
 * expect to be official. Ownership of these names is not enforced on chain; the warning only tells
 * a visitor that `deqen.degen` is not `degen.degen`.
 */
import { BRAND, CHAIN } from '@degen/config';
import { isValidName } from '@degen/sdk/core';

const APPS = [
  'hub',
  'wallet',
  'swap',
  'pump',
  'trade',
  'screener',
  'bridge',
  'market',
  'nft',
  'scan',
  'faucet',
  'quests',
  'docs',
  'names',
] as const;

const SERVICE = [
  'admin',
  'official',
  'support',
  'team',
  'treasury',
  'validator',
  'security',
  'airdrop',
] as const;

export const VERIFIED_NAMES: readonly string[] = [
  ...new Set(
    [CHAIN.codename, BRAND.short.toLowerCase(), ...APPS, ...SERVICE].filter((n) => isValidName(n)),
  ),
];
