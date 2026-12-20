import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { BridgeConfig, BridgeNetwork } from '../../src/bridge.ts';
import { PACKAGE_DIR, REPO_ROOT, readJson } from './config.ts';

export const BRIDGE_JSON_REL = 'packages/config/bridge.json';

export class BridgeConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`bridge.json is invalid:\n  - ${problems.join('\n  - ')}`);
    this.name = 'BridgeConfigError';
  }
}

const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;
const B58_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function networkProblems(env: string, n: BridgeNetwork): string[] {
  const problems: string[] = [];
  const kinds = new Map<string, 'evm' | 'solana'>();
  for (const c of n.chains) {
    const at = `${env}.chains.${c.id}`;
    if (kinds.has(c.id)) problems.push(`${at}: duplicate chain id`);
    kinds.set(c.id, c.kind);
    if (c.kind === 'evm') {
      if (c.evmChainId === undefined) problems.push(`${at}: evmChainId is required on EVM chains`);
      if (c.ws !== undefined) problems.push(`${at}: ws is Solana only`);
      if (c.bridgeAddress !== null && !EVM_ADDR.test(c.bridgeAddress))
        problems.push(`${at}: bridgeAddress must be a 0x address`);
    } else {
      if (c.evmChainId !== undefined) problems.push(`${at}: evmChainId is EVM only`);
      if (c.confirmations !== 0)
        problems.push(`${at}: Solana uses the finalized commitment; confirmations must be 0`);
      if (c.bridgeAddress !== null && !B58_KEY.test(c.bridgeAddress))
        problems.push(`${at}: bridgeAddress must be a base58 program id`);
    }
    if (env === 'local' && c.bridgeAddress === null)
      problems.push(`${at}: the local stand deploys at a fixed address; set bridgeAddress`);
  }
  const seen = new Set<string>();
  for (const a of n.assets) {
    const at = `${env}.assets.${a.chain}/${a.address}`;
    const kind = kinds.get(a.chain);
    if (!kind) {
      problems.push(`${at}: unknown chain`);
      continue;
    }
    if (seen.has(`${a.chain}/${a.address}`)) problems.push(`${at}: duplicate asset`);
    seen.add(`${a.chain}/${a.address}`);
    if (kind === 'evm' ? !EVM_ADDR.test(a.address) : !B58_KEY.test(a.address))
      problems.push(`${at}: address does not fit a ${kind} chain`);
    const min = BigInt(a.minAmount);
    const max = BigInt(a.maxPerTx);
    const daily = BigInt(a.dailyLimit);
    if (!(min <= max && max <= daily))
      problems.push(`${at}: need minAmount ≤ maxPerTx ≤ dailyLimit`);
    if (kind === 'solana' && max > 2n ** 64n - 1n) problems.push(`${at}: maxPerTx above u64`);
  }
  return problems;
}

/** Validates bridge.json against its schema and the rules the schema cannot express. */
export function validateBridgeConfig(data: unknown): BridgeConfig {
  const schema = readJson(join(PACKAGE_DIR, 'bridge.schema.json')) as Record<string, unknown>;
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);
  if (!validate(data)) {
    throw new BridgeConfigError(
      (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`),
    );
  }
  const cfg = data as BridgeConfig;
  const problems = Object.entries(cfg.networks).flatMap(([env, n]) => networkProblems(env, n));
  if (problems.length > 0) throw new BridgeConfigError(problems);
  return cfg;
}

export function loadBridgeConfig(root: string = REPO_ROOT): BridgeConfig {
  return validateBridgeConfig(readJson(join(root, BRIDGE_JSON_REL)));
}
