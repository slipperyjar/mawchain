import { describe, expect, it } from 'vitest';
import { APP_URLS, BECH32, CHAIN, DENOM, ENDPOINTS, ENVS } from '@degen/config';
import { configValues, docsEnv, hasPlaceholder, substitute, withPort } from '../src/lib/cfg';

describe('docsEnv', () => {
  it('documents the testnet unless DEGEN_ENV says otherwise', () => {
    expect(docsEnv(undefined)).toBe('testnet');
    expect(docsEnv('')).toBe('testnet');
    expect(docsEnv('devnet')).toBe('devnet');
    expect(() => docsEnv('mainnet')).toThrow(/DEGEN_ENV/);
  });
});

describe('configValues', () => {
  it.each(ENVS)('takes every value of %s from @degen/config', (env) => {
    const v = configValues(env);
    expect(v['chainId']).toBe(CHAIN.chainIds[env]);
    expect(v['prefix']).toBe(BECH32.accAddr);
    expect(v['denom']).toBe(DENOM.base);
    expect(v['display']).toBe(DENOM.display);
    expect(v['unit']).toBe(String(10n ** BigInt(DENOM.exponent)));
    expect(v['rest']).toBe(ENDPOINTS[env].rest.replace(/\/$/, ''));
    expect(v['api']).toBe(`${ENDPOINTS[env].api}/v1`);
    expect(v['url.faucet']).toBe(APP_URLS[env].faucet.replace(/\/$/, ''));
    for (const value of Object.values(v)) expect(value).not.toMatch(/\{\{|undefined/);
  });

  it('derives public service URLs for remote networks', () => {
    const v = configValues('testnet');
    expect(v['grpc']).toMatch(/^grpc\..+:443$/);
    expect(v['peers']).toBe(`${v['rpc']}/peers.json`);
    expect(v['installSh']).toBe(`${v['rpc']}/install.sh`);
    expect(v['chainInfo']).toBe(`${v['url.hub']}/chain-info.json`);
  });

  it('adds explicit ports for state sync', () => {
    expect(withPort('https://rpc.example')).toBe('https://rpc.example:443');
    expect(withPort('http://127.0.0.1:26657')).toBe('http://127.0.0.1:26657');
  });
});

describe('substitute', () => {
  const values = { chainId: 'net-1', 'url.hub': 'https://hub.x' };

  it('replaces placeholders, with or without spaces', () => {
    expect(substitute('chain {{chainId}} at {{ url.hub }}/x', values)).toBe(
      'chain net-1 at https://hub.x/x',
    );
    expect(substitute('no placeholders', values)).toBe('no placeholders');
  });

  it('fails on an unknown key instead of shipping it', () => {
    expect(() => substitute('{{nope}}', values, 'page.md')).toThrow(/\{\{nope\}\}.*page\.md/);
  });

  it('leaves single braces alone', () => {
    expect(substitute('{ "a": 1 } and {chainId}', values)).toBe('{ "a": 1 } and {chainId}');
    expect(hasPlaceholder('{chainId}')).toBe(false);
    expect(hasPlaceholder('x {{chainId}} y')).toBe(true);
  });
});
