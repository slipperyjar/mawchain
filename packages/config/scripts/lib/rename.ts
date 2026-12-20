import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHAIN_JSON_REL,
  ConfigError,
  UNSAFE_TEXT_RE,
  parseGasPrice,
  readJson,
  validateConfig,
} from './config.ts';
import type { ChainConfig } from './config.ts';
import { runCodegen } from './codegen.ts';

export interface RenameOptions {
  name?: string;
  short?: string;
  prefix?: string;
  denom?: string;
  display?: string;
  domain?: string;
}

/** HRP rule from P00: lowercase letters only, 1–83 characters. */
export function validateHrp(hrp: string): string | null {
  if (!/^[a-z]+$/.test(hrp)) return `prefix "${hrp}" must contain only lowercase letters a–z`;
  if (hrp.length < 1 || hrp.length > 83) return `prefix "${hrp}" must be 1–83 characters long`;
  return null;
}

export function validateRenameOptions(o: RenameOptions): string[] {
  const problems: string[] = [];
  const hasControl = (s: string) => UNSAFE_TEXT_RE.test(s);
  if (o.name !== undefined && (o.name.trim() === '' || o.name.length > 64 || hasControl(o.name))) {
    problems.push('--name must be 1–64 visible characters');
  }
  if (
    o.short !== undefined &&
    (o.short.trim() === '' || o.short.length > 32 || hasControl(o.short))
  ) {
    problems.push('--short must be 1–32 visible characters');
  }
  if (o.prefix !== undefined) {
    const p = validateHrp(o.prefix);
    if (p) problems.push(p);
  }
  if (o.denom !== undefined && !/^u[a-z][a-z0-9]{1,126}$/.test(o.denom)) {
    problems.push(
      `--denom "${o.denom}" must be a micro denom like "udegen" (u + lowercase letters/digits)`,
    );
  }
  if (o.display !== undefined && !/^[A-Z][A-Z0-9]{1,11}$/.test(o.display)) {
    problems.push(`--display "${o.display}" must be an uppercase ticker, 2–12 chars`);
  }
  if (
    o.domain !== undefined &&
    !/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(o.domain)
  ) {
    problems.push(`--domain "${o.domain}" must be a lowercase hostname like "example.xyz"`);
  }
  if (Object.values(o).every((v) => v === undefined)) {
    problems.push(
      'nothing to rename: pass at least one of --name --short --prefix --denom --display --domain',
    );
  }
  return problems;
}

/** Returns a new config with the rename applied (does not touch disk). */
export function applyRename(cfg: ChainConfig, o: RenameOptions): ChainConfig {
  const next: ChainConfig = structuredClone(cfg);
  if (o.name !== undefined) {
    next.brand.name = o.name;
    // Keep `short` in sync unless it was given explicitly: first word of the new name.
    next.brand.short = o.short ?? o.name.trim().split(/\s+/)[0] ?? o.name;
  }
  if (o.short !== undefined) next.brand.short = o.short;
  if (o.domain !== undefined) next.brand.domain = o.domain;
  if (o.prefix !== undefined) next.bech32Prefix = o.prefix;
  if (o.display !== undefined) next.nativeDenom.display = o.display;
  if (o.denom !== undefined) {
    const { amount } = parseGasPrice(cfg.gasPrice);
    next.nativeDenom.base = o.denom;
    next.gasPrice = `${amount}${o.denom}`;
  }
  return next;
}

export interface FrozenChange {
  field: string;
  from: string;
  to: string;
}

/** Fields from the freeze list (04 §4) that this rename changes. */
export function frozenChanges(before: ChainConfig, after: ChainConfig): FrozenChange[] {
  const pairs: Array<[string, string, string]> = [
    ['brand.name', before.brand.name, after.brand.name],
    ['brand.domain', before.brand.domain, after.brand.domain],
    ['bech32Prefix', before.bech32Prefix, after.bech32Prefix],
    ['nativeDenom.base', before.nativeDenom.base, after.nativeDenom.base],
    ['nativeDenom.display', before.nativeDenom.display, after.nativeDenom.display],
  ];
  return pairs.filter(([, a, b]) => a !== b).map(([field, from, to]) => ({ field, from, to }));
}

/** Reads the freeze list bullet points from docs/knowledge/04-roadmap.md §4, if present. */
export function readFreezeList(root: string): string[] {
  const path = join(root, 'docs/knowledge/04-roadmap.md');
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');
  const start = text.indexOf('## §4.');
  if (start === -1) return [];
  const end = text.indexOf('\n## ', start + 1);
  return text
    .slice(start, end === -1 ? undefined : end)
    .split('\n')
    .filter((l) => /^- \[[ x]\] /.test(l))
    .map((l) => l.replace(/^- \[[ x]\] /, ''));
}

export function runRename(root: string, o: RenameOptions) {
  const problems = validateRenameOptions(o);
  if (problems.length > 0) throw new ConfigError(problems);
  const path = join(root, CHAIN_JSON_REL);
  const before = validateConfig(readJson(path));
  const after = validateConfig(applyRename(before, o));
  writeFileSync(path, `${JSON.stringify(after, null, 2)}\n`);
  const codegen = runCodegen(root);
  return { before, after, frozen: frozenChanges(before, after), codegen };
}
