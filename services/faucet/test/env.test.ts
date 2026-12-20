import { describe, expect, it } from 'vitest';
import { loadFaucetEnv } from '../src/env.ts';
import { ONE } from './helpers.ts';

const base = { DATABASE_URL: 'postgres://x' };

describe('faucet env', () => {
  it('has the P09 defaults and reports missing secrets by name', () => {
    const e = loadFaucetEnv(base);
    expect(e.port).toBe(8090);
    expect(e.metricsPort).toBe(9466);
    expect(e.amount).toBe(1000n * ONE);
    expect(e.bonusMultiplier).toBe(2);
    expect(e.cooldownMs).toBe(24 * 3_600_000);
    expect(e.ipPerDay).toBe(3);
    expect(e.minXAgeDays).toBe(30);
    expect(e.batchIntervalMs).toBe(3000);
    expect(e.batchSize).toBe(50);
    expect(e.requireX).toBe(true);
    // localnet (vitest → DEGEN_ENV unset → local): the captcha may be off
    expect(e.missing).toEqual(['FAUCET_MNEMONIC', 'SESSION_SECRET', 'INTERNAL_TOKEN']);
  });

  it('parses FAUCET_AMOUNT in DEGEN, exactly', () => {
    expect(loadFaucetEnv({ ...base, FAUCET_AMOUNT: '2.5' }).amount).toBe(2_500_000n);
    expect(() => loadFaucetEnv({ ...base, FAUCET_AMOUNT: '1e3' })).toThrow(/FAUCET_AMOUNT/);
    expect(() => loadFaucetEnv({ ...base, FAUCET_AMOUNT: '0' })).toThrow(/greater than 0/);
    expect(() => loadFaucetEnv({ ...base, FAUCET_AMOUNT: '0.0000001' })).toThrow(/FAUCET_AMOUNT/);
  });

  it('refuses bad limits instead of opening the faucet', () => {
    expect(() => loadFaucetEnv({ ...base, FAUCET_BATCH_SIZE: '51' })).toThrow(/FAUCET_BATCH_SIZE/);
    expect(() => loadFaucetEnv({ ...base, FAUCET_COOLDOWN_H: '0' })).toThrow(/FAUCET_COOLDOWN_H/);
    expect(() => loadFaucetEnv({ ...base, FAUCET_PAUSED: 'maybe' })).toThrow(/FAUCET_PAUSED/);
    expect(() => loadFaucetEnv({ ...base, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/);
  });

  it('needs both Turnstile keys or neither', () => {
    expect(() => loadFaucetEnv({ ...base, TURNSTILE_SECRET: 'x' })).toThrow(/TURNSTILE/);
    const e = loadFaucetEnv({ ...base, TURNSTILE_SECRET: 'x', TURNSTILE_SITE_KEY: 'y' });
    expect(e.turnstileSiteKey).toBe('y');
  });

  it('mock X works only on localnet and does not need the internal token', () => {
    const e = loadFaucetEnv({
      ...base,
      FAUCET_MOCK_X: '1',
      FAUCET_MNEMONIC: 'm',
      SESSION_SECRET: 's'.repeat(32),
    });
    expect(e.mockX).toBe(true);
    expect(e.missing).toEqual([]);
    const prev = process.env.DEGEN_ENV;
    process.env.DEGEN_ENV = 'testnet';
    try {
      expect(() => loadFaucetEnv({ ...base, FAUCET_MOCK_X: '1' })).toThrow(/localnet test flag/);
      // outside localnet the captcha is required
      expect(loadFaucetEnv(base).missing).toContain('TURNSTILE_SECRET');
      expect(loadFaucetEnv(base).proxyHops).toBe(1);
    } finally {
      if (prev === undefined) delete process.env.DEGEN_ENV;
      else process.env.DEGEN_ENV = prev;
    }
  });

  it('API_URL may be given with or without /v1', () => {
    expect(loadFaucetEnv({ ...base, API_URL: 'http://api:8080/v1/' }).apiUrl).toBe(
      'http://api:8080',
    );
  });
});
