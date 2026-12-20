import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

// Folder layout of 00 §5.
const PACKAGES = ['config', 'types', 'proto-ts', 'sdk', 'react', 'ui', 'wallet-core', 'bridge-kit'];
const APPS = [
  'hub',
  'wallet-web',
  'wallet-ext',
  'swap',
  'pump',
  'trade',
  'screener',
  'nft',
  'bridge',
  'scan',
  'faucet',
  'names',
  'quests',
  'docs',
];
const SERVICES = ['indexer', 'api', 'faucet', 'bridge-attester', 'tg-bot'];
const PLAIN = [
  'chain',
  'contracts/solana-bridge',
  'contracts/evm-bridge',
  'infra/ansible',
  'infra/docker',
  'infra/monitoring',
  'infra/localnet',
  'infra/bridge-stand',
  'infra/runbooks',
];

describe('repository layout (00 §5)', () => {
  it.each([
    ...PACKAGES.map((p) => `packages/${p}`),
    ...APPS.map((a) => `apps/${a}`),
    ...SERVICES.map((s) => `services/${s}`),
  ])('%s is a workspace package with a README', (dir) => {
    const pkg = JSON.parse(read(`${dir}/package.json`)) as { name: string; private: boolean };
    expect(pkg.name).toMatch(/^@degen\//);
    expect(pkg.private).toBe(true);
    expect(existsSync(join(root, dir, 'README.md'))).toBe(true);
  });

  it.each(PLAIN)('%s exists with a README', (dir) => {
    expect(existsSync(join(root, dir, 'README.md'))).toBe(true);
  });

  it('package names are unique', () => {
    const names = [
      ...PACKAGES.map((p) => `packages/${p}`),
      ...APPS.map((a) => `apps/${a}`),
      ...SERVICES.map((s) => `services/${s}`),
      'infra/localnet',
      'infra/bridge-stand',
      'contracts/solana-bridge',
      'contracts/evm-bridge',
    ].map((d) => (JSON.parse(read(`${d}/package.json`)) as { name: string }).name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('every service has an .env.example without values', () => {
    for (const dir of [...SERVICES.map((s) => `services/${s}`), 'infra/localnet', '.']) {
      const lines = read(`${dir}/.env.example`)
        .split('\n')
        .filter((l) => l.trim() !== '' && !l.startsWith('#'));
      expect(lines.length, `${dir}/.env.example declares variables`).toBeGreaterThan(0);
      for (const line of lines)
        expect(line, `${dir}/.env.example must not carry values`).toMatch(/^[A-Z][A-Z0-9_]*=$/);
    }
  });

  it('knowledge base and the contributor and security guides are present', () => {
    expect(readdirSync(join(root, 'docs/knowledge')).filter((f) => f.endsWith('.md'))).toHaveLength(
      5,
    );
    for (const f of ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'DECISIONS.md'])
      expect(existsSync(join(root, f)), f).toBe(true);
  });

  it('pins Node 22 LTS and the package manager', () => {
    const pkg = JSON.parse(read('package.json')) as {
      engines: { node: string };
      packageManager: string;
    };
    expect(read('.nvmrc').trim()).toBe('22');
    expect(pkg.engines.node).toMatch(/^>=22\./);
    expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
  });
});
