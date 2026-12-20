import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { APP_DIRS as APP_DIRS_SRC } from '../../src/apps.ts';

export const ENV_NAMES = ['local', 'devnet', 'testnet'] as const;
export type EnvName = (typeof ENV_NAMES)[number];

/** Keys of `chain.json → apps`, in the order of 00 §6. */
export const APP_KEYS = [
  'hub',
  'wallet',
  'swap',
  'pump',
  'screener',
  'trade',
  'bridge',
  'nft',
  'scan',
  'faucet',
  'quests',
  'docs',
  'names',
  'waitlist',
] as const;
export type AppKey = (typeof APP_KEYS)[number];

/** Repository folder of every app with a dev port (00 §5). */
export const APP_DIRS: Record<AppKey, string> = APP_DIRS_SRC;

/** Ports reserved by infrastructure (00 §6); apps must not collide with them. */
export const RESERVED_PORTS: Record<number, string> = {
  26657: 'CometBFT RPC',
  26656: 'CometBFT p2p',
  1317: 'REST API',
  9090: 'gRPC',
  8080: 'Indexer API',
  8090: 'Faucet service',
  5432: 'Postgres',
  6379: 'Redis',
  6006: 'Storybook (@degen/ui)',
};

export interface ChainEndpointsRaw {
  chainId: string;
  rpc: string;
  rest: string;
  api: string;
}

export interface ChainConfig {
  codename: string;
  brand: { name: string; short: string; domain: string; x: string; telegram: string };
  bech32Prefix: string;
  coinType: number;
  coinTypeStatus: 'temporary' | 'final';
  nativeDenom: { base: string; display: string; exponent: number };
  chains: Record<EnvName, ChainEndpointsRaw>;
  gasPrice: string;
  memoAppTagPrefix: string;
  taVanitySuffix: string | null;
  simUsdRate: string | null;
  apps: Record<AppKey, number>;
}

const here = dirname(fileURLToPath(import.meta.url));

/** packages/config */
export const PACKAGE_DIR = resolve(here, '..', '..');
/** Repository root. */
export const REPO_ROOT = resolve(PACKAGE_DIR, '..', '..');

export const CHAIN_JSON_REL = 'packages/config/chain.json';
export const SCHEMA_REL = 'packages/config/chain.schema.json';

/** Control, bidi and zero-width characters that must never appear in display text. */
export const UNSAFE_TEXT_RE =
  // eslint-disable-next-line no-control-regex -- the whole point is to match control characters
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`chain.json is invalid:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

let cachedValidator: ((data: unknown) => string[]) | null = null;

function schemaValidator(): (data: unknown) => string[] {
  if (cachedValidator) return cachedValidator;
  const schema = readJson(join(PACKAGE_DIR, 'chain.schema.json')) as Record<string, unknown>;
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);
  cachedValidator = (data) => {
    if (validate(data)) return [];
    return (validate.errors ?? []).map(
      (e) =>
        `${e.instancePath || '/'} ${e.message ?? 'is invalid'}${e.params ? ` ${JSON.stringify(e.params)}` : ''}`,
    );
  };
  return cachedValidator;
}

/** Splits `0.01udegen` into `{ amount: '0.01', denom: 'udegen' }`. */
export function parseGasPrice(gasPrice: string): { amount: string; denom: string } {
  const m = /^((?:0|[1-9][0-9]*)(?:\.[0-9]+)?)([a-z][a-z0-9]*)$/.exec(gasPrice);
  if (!m?.[1] || !m[2]) throw new ConfigError([`gasPrice "${gasPrice}" must look like 0.01udegen`]);
  return { amount: m[1], denom: m[2] };
}

/** Checks that schema validation cannot express. Returns a list of problems. */
export function semanticProblems(cfg: ChainConfig): string[] {
  const problems: string[] = [];

  const { denom } = parseGasPrice(cfg.gasPrice);
  if (denom !== cfg.nativeDenom.base) {
    problems.push(
      `gasPrice denom "${denom}" must equal nativeDenom.base "${cfg.nativeDenom.base}"`,
    );
  }
  if (cfg.nativeDenom.base.toUpperCase() === cfg.nativeDenom.display) {
    problems.push('nativeDenom.display must differ from nativeDenom.base');
  }

  const chainIds = ENV_NAMES.map((env) => cfg.chains[env].chainId);
  if (new Set(chainIds).size !== chainIds.length) {
    problems.push(`chain IDs must be unique per environment, got ${chainIds.join(', ')}`);
  }
  for (const env of ['devnet', 'testnet'] as const) {
    for (const key of ['rpc', 'rest', 'api'] as const) {
      if (!cfg.chains[env][key].startsWith('https://')) {
        problems.push(`chains.${env}.${key} must use https://`);
      }
    }
  }

  const seen = new Map<number, string>();
  for (const key of APP_KEYS) {
    const port = cfg.apps[key];
    const reserved = RESERVED_PORTS[port];
    if (reserved) problems.push(`apps.${key} port ${port} collides with ${reserved}`);
    const other = seen.get(port);
    if (other) problems.push(`apps.${key} port ${port} duplicates apps.${other}`);
    seen.set(port, key);
  }

  if (!cfg.memoAppTagPrefix.startsWith(`${cfg.codename}:`)) {
    problems.push(`memoAppTagPrefix must start with "${cfg.codename}:" (02 §1.6)`);
  }
  return problems;
}

/** Non-fatal warnings about the current values. */
export function configWarnings(cfg: ChainConfig): string[] {
  const warnings: string[] = [];
  // bech32 strings are limited to 90 chars by most libraries; a 32-byte TA uses 52 data + 6 checksum chars.
  if (cfg.bech32Prefix.length + 1 + 52 + 6 > 90) {
    warnings.push(
      `bech32Prefix "${cfg.bech32Prefix}" makes 32-byte Token Addresses longer than 90 chars; most bech32 libraries reject them`,
    );
  }
  if (cfg.coinTypeStatus === 'temporary') {
    warnings.push(
      `coinType ${cfg.coinType} is temporary: pick a free SLIP-44 number before the public testnet (04 §4)`,
    );
  }
  if (/<[^>]+>/.test(cfg.brand.x) || /<[^>]+>/.test(cfg.brand.telegram)) {
    warnings.push('brand.x / brand.telegram still contain placeholders');
  }
  return warnings;
}

/** Validates arbitrary JSON against chain.schema.json and the semantic rules. */
export function validateConfig(data: unknown): ChainConfig {
  const schemaProblems = schemaValidator()(data);
  if (schemaProblems.length > 0) throw new ConfigError(schemaProblems);
  const cfg = data as ChainConfig;
  const problems = semanticProblems(cfg);
  if (problems.length > 0) throw new ConfigError(problems);
  return cfg;
}

export function loadConfig(root: string = REPO_ROOT): ChainConfig {
  return validateConfig(readJson(join(root, CHAIN_JSON_REL)));
}
