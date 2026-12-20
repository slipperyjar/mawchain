import { describe, expect, it } from 'vitest';
import { loadAttesterEnv } from '../src/env.ts';

const base = {
  DATABASE_URL: 'postgres://x',
  ATTESTER_MNEMONIC: 'test only',
  ATTESTER_EVM_KEY: '11'.repeat(32),
  ATTESTER_SOLANA_SEED: '22'.repeat(32),
  RELAYER_EVM_KEY: '33'.repeat(32),
  RELAYER_SOLANA_SECRET: JSON.stringify(Array.from({ length: 64 }, (_, i) => i)),
};

describe('attester env', () => {
  it('reads both local chains from bridge.json with every role', () => {
    const e = loadAttesterEnv(base);
    expect(e.env).toBe('local');
    expect(e.chains.map((c) => c.id)).toEqual(['evm-local', 'solana-local']);
    expect([...e.roles]).toEqual(['watch', 'sign', 'relay', 'reconcile']);
    expect(e.domain).toBe('DEGEN_BRIDGE_V1');
    expect(e.chains[0]!.startBlock).toBe(0n);
    expect(e.relayerSolanaSecret).toHaveLength(64);
  });

  it('overrides RPCs and narrows chains', () => {
    const e = loadAttesterEnv({
      ...base,
      ATTESTER_CHAINS: 'evm-local',
      BRIDGE_RPC_EVM_LOCAL: 'http://anvil:8545/',
    });
    expect(e.chains).toHaveLength(1);
    expect(e.chains[0]!.rpc).toBe('http://anvil:8545');
  });

  it.each<[string, Record<string, string | undefined>, RegExp]>([
    ['no database', { DATABASE_URL: undefined }, /DATABASE_URL/],
    ['no operator', { ATTESTER_MNEMONIC: undefined }, /ATTESTER_MNEMONIC/],
    ['sign without the EVM key', { ATTESTER_EVM_KEY: undefined }, /ATTESTER_EVM_KEY/],
    [
      'relay without the Solana payer',
      { RELAYER_SOLANA_SECRET: undefined },
      /RELAYER_SOLANA_SECRET/,
    ],
    ['short EVM key', { ATTESTER_EVM_KEY: 'abcd' }, /32-byte hex/],
    ['short Solana secret', { RELAYER_SOLANA_SECRET: '[1,2,3]' }, /64 bytes/],
    ['unknown role', { ATTESTER_ROLES: 'watch,mint' }, /unknown role/],
    ['unknown chain', { ATTESTER_CHAINS: 'mainnet' }, /not in bridge.json/],
    ['auto-pause without guardian keys', { AUTO_PAUSE: '1' }, /GUARDIAN_MNEMONIC/],
  ])('refuses %s', (_n, over, re) => {
    expect(() => loadAttesterEnv({ ...base, ...over })).toThrow(re);
  });

  it('a watch-only attester needs no external keys', () => {
    const e = loadAttesterEnv({
      DATABASE_URL: 'x',
      ATTESTER_MNEMONIC: 'm',
      ATTESTER_ROLES: 'watch',
    });
    expect(e.evmKey).toBeNull();
  });
});
