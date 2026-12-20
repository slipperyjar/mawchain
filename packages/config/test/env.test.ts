import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APP_PORTS,
  BECH32,
  DENOM,
  ENDPOINTS,
  appUrl,
  chainInfo,
  endpoints,
  getEnv,
  hdPath,
  parseEnv,
} from '../src/index.ts';
import { loadConfig } from '../scripts/lib/config.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('@degen/config runtime', () => {
  it('mirrors chain.json', () => {
    const cfg = loadConfig();
    expect(BECH32.prefix).toBe(cfg.bech32Prefix);
    expect(DENOM).toEqual(cfg.nativeDenom);
    expect(APP_PORTS).toEqual(cfg.apps);
    expect(ENDPOINTS.local.chainId).toBe(cfg.chains.local.chainId);
  });

  it('getEnv defaults to local and follows DEGEN_ENV', () => {
    vi.stubEnv('DEGEN_ENV', '');
    expect(getEnv()).toBe('local');
    vi.stubEnv('DEGEN_ENV', 'devnet');
    expect(getEnv()).toBe('devnet');
    expect(endpoints().chainId).toBe(ENDPOINTS.devnet.chainId);
    expect(appUrl('hub')).toBe(`https://devnet.${loadConfig().brand.domain}`);
    expect(chainInfo().chainId).toBe(ENDPOINTS.devnet.chainId);
  });

  it('getEnv rejects unknown DEGEN_ENV values', () => {
    vi.stubEnv('DEGEN_ENV', 'mainnet');
    expect(() => getEnv()).toThrow(/DEGEN_ENV/);
  });

  it('getEnv follows the Vite mode in frontends', () => {
    vi.stubEnv('MODE', 'testnet');
    expect(getEnv()).toBe('testnet');
    vi.stubEnv('MODE', 'production');
    expect(getEnv()).toBe('testnet');
    vi.stubEnv('MODE', 'staging');
    vi.stubEnv('DEGEN_ENV', '');
    expect(() => getEnv()).toThrow(/Vite mode/);
  });

  it('parseEnv only accepts known environments', () => {
    expect(parseEnv('local')).toBe('local');
    expect(parseEnv('prod')).toBeNull();
    expect(parseEnv(undefined)).toBeNull();
  });

  it('hdPath uses the coin type from chain.json', () => {
    expect(hdPath()).toBe(`m/44'/${loadConfig().coinType}'/0'/0/0`);
    expect(hdPath(7)).toBe(`m/44'/${loadConfig().coinType}'/0'/0/7`);
    expect(() => hdPath(-1)).toThrow(RangeError);
    expect(() => hdPath(1.5)).toThrow(RangeError);
  });
});
