/**
 * Facts the pages state about the chain. Identity (name, prefix, denom, gas price, TA
 * suffix) comes from `@degen/config`; module numbers are the starting parameters of
 * docs/knowledge/01-chain-spec.md (§4, §7, §8, §9), marked TUNE there: governance can change them
 * without an upgrade, and the pages say so next to them.
 */
import { BECH32, CHAIN, COIN_TYPE_STATUS, DENOM, GAS_PRICE, TA_VANITY_SUFFIX } from '@degen/config';

export const PREFIX = `${BECH32.accAddr}1`;
export const COIN = DENOM.display;
export const NAME_TLD = `.${CHAIN.codename}`;
export const TA_SUFFIX = TA_VANITY_SUFFIX;
/** Whether the network has its own SLIP-44 coin type yet (01 §1); the copy only claims it when final. */
export const OWN_COIN_TYPE = (COIN_TYPE_STATUS as string) === 'final';

/** 1 DEGEN = 10^exponent base units, written out for the spec sheet. */
export const BASE_UNITS = `1 ${DENOM.display} = 10^${DENOM.exponent} ${DENOM.base}`;

export interface SpecRow {
  label: string;
  value: string;
  note?: string;
}

/**
 * The spec sheet on /chain/ (01 §1, §4). No chain id: it names the testnet, which the pre-launch
 * site does not announce yet.
 */
export const SPEC_SHEET: SpecRow[] = [
  { label: 'Addresses', value: `${PREFIX}…`, note: 'bech32, 20 bytes' },
  { label: 'Token Addresses', value: `${PREFIX}…${TA_SUFFIX ?? ''}`, note: '32 bytes' },
  { label: 'Native coin', value: COIN, note: BASE_UNITS },
  { label: 'Block time', value: '≈ 1 s', note: 'TUNE' },
  { label: 'Finality', value: 'on commit', note: 'no reorgs' },
  { label: 'Min gas price', value: `${GAS_PRICE.amount} ${GAS_PRICE.denom}`, note: 'TUNE' },
  { label: 'Engine', value: 'Cosmos SDK 0.53 · CometBFT 0.38' },
  { label: 'Genesis supply', value: `1,000,000,000 ${COIN}`, note: 'TUNE' },
  { label: 'Validators', value: 'up to 50', note: '24 h unbonding' },
];

export interface ModuleCard {
  id: string;
  code: string;
  title: string;
  text: string;
}

/** Custom modules (01 §5): native Go, no VM. */
export const MODULES: ModuleCard[] = [
  {
    id: 'token',
    code: 'x/token',
    title: 'Token registry',
    text: 'Every coin gets its own address. Its details are checked on chain, and coins sent to a coin address by mistake are refused.',
  },
  {
    id: 'launchpad',
    code: 'x/launchpad',
    title: 'Bonding curves',
    text: 'Launch a coin on a curve. When the curve sells out, the coin moves into a pool in the same block.',
  },
  {
    id: 'amm',
    code: 'x/amm',
    title: 'Pools',
    text: 'Pools for any pair, three fee levels, routes through up to three pools. Rounding always favors the pool.',
  },
  {
    id: 'names',
    code: 'x/names',
    title: 'Names',
    text: `Readable ${NAME_TLD} names for addresses, with records and an NFT avatar.`,
  },
  {
    id: 'nftlaunch',
    code: 'x/nftlaunch',
    title: 'NFT drops',
    text: 'Collections with mint phases, allowlists, reveal and soulbound badges.',
  },
  {
    id: 'nftmarket',
    code: 'x/nftmarket',
    title: 'NFT market',
    text: 'Listings held by the chain, sweeps of up to 20 items, item and collection offers, royalties.',
  },
  {
    id: 'bridge',
    code: 'x/bridge',
    title: 'Bridge',
    text: 'A fixed set of signers approves every transfer in or out, with rolling limits and a pause switch.',
  },
];

export interface CoinStage {
  id: string;
  code: string;
  title: string;
  text: string;
  /** share of the curve sold when the stage starts, in bps (drives the illustration) */
  progressBps: number;
}

/** "Life of a coin" (01 §8 defaults, TUNE). */
export const COIN_STAGES: CoinStage[] = [
  {
    id: 'deploy',
    code: 'STAGE 01',
    title: 'Launch a coin',
    text: `Pick a ticker and pay a 10 ${COIN} fee. Your browser finds a Token Address ending in …${TA_SUFFIX ?? ''}. A dev buy is optional and capped at 10% of the curve.`,
    progressBps: 0,
  },
  {
    id: 'curve',
    code: 'STAGE 02',
    title: 'Trade the curve',
    text: `The price rises with every buy. 79.31% of the supply sells on the curve. Each trade pays 1%, and 30% of that goes to the creator.`,
    progressBps: 3500,
  },
  {
    id: 'graduate',
    code: 'STAGE 03',
    title: 'Graduate',
    text: `At about 8,500 ${COIN} collected the curve sells out. The chain opens a pool in the same transaction and burns the LP, so nobody can pull it.`,
    progressBps: 10_000,
  },
  {
    id: 'market',
    code: 'STAGE 04',
    title: 'Open market',
    text: 'The coin trades in Swap, shows up in the Screener and the Terminal tracks it. No migration step, no waiting.',
    progressBps: 10_000,
  },
];

/** Curve shape for the illustration: price ∝ 1 / (virtual tokens left)² on the default curve. */
export const CURVE = {
  virtualToken: 1_073_000_000,
  realToken: 793_100_000,
} as const;
