import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, PACKAGE_DIR, configWarnings, validateConfig } from '../scripts/lib/config.ts';
import type { ChainConfig } from '../scripts/lib/config.ts';

const base = JSON.parse(readFileSync(join(PACKAGE_DIR, 'chain.json'), 'utf8')) as ChainConfig;
const mutate = (fn: (c: ChainConfig) => void): unknown => {
  const c = structuredClone(base);
  fn(c);
  return c;
};

describe('chain.json validation', () => {
  it('accepts the committed chain.json', () => {
    expect(() => validateConfig(base)).not.toThrow();
  });

  it.each<[string, (c: ChainConfig) => void]>([
    ['uppercase HRP', (c) => void (c.bech32Prefix = 'Degen')],
    ['HRP with digits', (c) => void (c.bech32Prefix = 'deg3n')],
    ['empty HRP', (c) => void (c.bech32Prefix = '')],
    ['HRP longer than 83', (c) => void (c.bech32Prefix = 'a'.repeat(84))],
    ['unknown top-level key', (c) => void ((c as unknown as Record<string, unknown>).extra = 1)],
    ['missing app port', (c) => void delete (c.apps as Partial<ChainConfig['apps']>).names],
    ['vanity suffix outside bech32 charset', (c) => void (c.taVanitySuffix = 'bio')],
    [
      'control char in brand name',
      (c) => void (c.brand.name = `Degen${String.fromCharCode(0x202e)}Chain`),
    ],
    ['float-looking coin type', (c) => void (c.coinType = 1.5)],
    ['bad chain id', (c) => void (c.chains.local.chainId = 'Degen Local')],
    ['endpoint with trailing slash', (c) => void (c.chains.local.rpc = 'http://127.0.0.1:26657/')],
    ['gas price denom mismatch', (c) => void (c.gasPrice = '0.01uatom')],
    ['http endpoint on testnet', (c) => void (c.chains.testnet.rpc = 'http://rpc.{domain}')],
    ['duplicate chain ids', (c) => void (c.chains.devnet.chainId = c.chains.local.chainId)],
    ['app port colliding with Postgres', (c) => void (c.apps.swap = 5432)],
    ['two apps on one port', (c) => void (c.apps.swap = c.apps.hub)],
    ['memo prefix without codename', (c) => void (c.memoAppTagPrefix = 'other:app=')],
  ])('rejects %s', (_name, fn) => {
    expect(() => validateConfig(mutate(fn))).toThrow(ConfigError);
  });

  it('warns about a temporary coin type and long prefixes', () => {
    expect(configWarnings(base).join('\n')).toContain('temporary');
    const long = mutate((c) => void (c.bech32Prefix = 'a'.repeat(40))) as ChainConfig;
    expect(configWarnings(long).join('\n')).toContain('90 chars');
  });
});
