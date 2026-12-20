import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, REPO_ROOT } from '../scripts/lib/config.ts';
import { runCodegen } from '../scripts/lib/codegen.ts';
import { GENERATED_FILES } from '../scripts/lib/generate.ts';
import {
  readFreezeList,
  runRename,
  validateHrp,
  validateRenameOptions,
} from '../scripts/lib/rename.ts';
import { makeTempRoot } from './helpers.ts';

const read = (root: string, rel: string) => readFileSync(join(root, rel), 'utf8');

describe('pnpm rename', () => {
  it('--prefix test changes the HRP in every generated file', () => {
    const root = makeTempRoot();
    runCodegen(root);
    const before = JSON.parse(read(root, 'packages/config/chain.json')).bech32Prefix as string;
    const { frozen } = runRename(root, { prefix: 'test' });

    expect(frozen).toEqual([{ field: 'bech32Prefix', from: before, to: 'test' }]);
    expect(JSON.parse(read(root, 'packages/config/chain.json')).bech32Prefix).toBe('test');
    expect(read(root, GENERATED_FILES.ts)).toContain('"prefix": "test"');
    expect(read(root, GENERATED_FILES.ts)).toContain('"valAddr": "testvaloper"');
    expect(read(root, GENERATED_FILES.go)).toContain('const Bech32Prefix = "test"');
    expect(read(root, GENERATED_FILES.go)).toContain('const Bech32PrefixValAddr = "testvaloper"');
    expect(JSON.parse(read(root, GENERATED_FILES.chainInfo)).bech32Config.bech32PrefixAccAddr).toBe(
      'test',
    );
    expect(read(root, GENERATED_FILES.localnetEnv)).toContain('DEGEN_BECH32_PREFIX=test\n');
    expect(read(root, GENERATED_FILES.ansibleChain)).toContain('degen_bech32_prefix: "test"\n');
  });

  it('renames brand, denom (keeping the gas price amount), ticker and domain', () => {
    const root = makeTempRoot();
    const { after } = runRename(root, {
      name: 'Trench Net',
      denom: 'utrench',
      display: 'TRENCH',
      domain: 'trench.xyz',
    });
    expect(after.brand).toMatchObject({
      name: 'Trench Net',
      short: 'Trench',
      domain: 'trench.xyz',
    });
    expect(after.nativeDenom).toEqual({ base: 'utrench', display: 'TRENCH', exponent: 6 });
    expect(after.gasPrice).toBe('0.01utrench');
    const chainInfo = JSON.parse(read(root, GENERATED_FILES.chainInfo));
    expect(chainInfo.rpc).toBe('https://rpc.trench.xyz');
    expect(chainInfo.chainName).toBe('Trench Net Testnet');
    expect(read(root, GENERATED_FILES.ts)).toContain('"swap": "https://swap.trench.xyz"');
    expect(read(root, GENERATED_FILES.publicNetworkEnv)).toContain(
      "DEGEN_TESTNET_RPC='https://rpc.trench.xyz'\n",
    );
  });

  it('validates the HRP: lowercase letters only, 1–83 chars', () => {
    expect(validateHrp('test')).toBeNull();
    expect(validateHrp('a'.repeat(83))).toBeNull();
    expect(validateHrp('Test')).not.toBeNull();
    expect(validateHrp('te1')).not.toBeNull();
    expect(validateHrp('')).not.toBeNull();
    expect(validateHrp('a'.repeat(84))).not.toBeNull();
  });

  it('rejects bad values and an empty rename without touching chain.json', () => {
    const root = makeTempRoot();
    const before = read(root, 'packages/config/chain.json');
    expect(() => runRename(root, { prefix: 'Bad' })).toThrow(ConfigError);
    expect(() => runRename(root, {})).toThrow(ConfigError);
    expect(read(root, 'packages/config/chain.json')).toBe(before);
    expect(validateRenameOptions({ denom: 'degen' })).toHaveLength(1);
    expect(validateRenameOptions({ display: 'degen' })).toHaveLength(1);
    expect(validateRenameOptions({ domain: 'Bad Domain' })).toHaveLength(1);
  });

  it('reads the freeze list from 04-roadmap §4', () => {
    const list = readFreezeList(REPO_ROOT);
    expect(list.length).toBeGreaterThanOrEqual(6);
    expect(list.join('\n')).toContain('bech32Prefix');
  });

  it('a rename is fully reverted by git checkout', () => {
    const root = makeTempRoot();
    runCodegen(root);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: root,
        encoding: 'utf8',
      });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'base');
    runRename(root, { prefix: 'test' });
    expect(git('status', '--porcelain')).not.toBe('');
    git('checkout', '--', '.');
    expect(git('status', '--porcelain')).toBe('');
    expect(runCodegen(root, { check: true }).written).toEqual([]);
  });
});
