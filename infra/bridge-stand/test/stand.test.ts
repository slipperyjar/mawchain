import { describe, expect, it } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import { bridgeNetwork } from '@degen/config';
import {
  ATTESTERS,
  GUARDIAN,
  THRESHOLD,
  USER,
  base58,
  solanaSecret,
  testSeed,
} from '../lib/keys.ts';
import { STAND_ETH_DAILY, standParams } from '../lib/params.ts';
import { attesterEnv } from '../lib/stand-env.ts';

describe('stand keys', () => {
  it('derives distinct, well-formed keys for every role', () => {
    const evm = [...ATTESTERS.flatMap((a) => [a.evmSigner, a.relayerEvm]), GUARDIAN.evm, USER.evm];
    const sol = [
      ...ATTESTERS.flatMap((a) => [a.solanaSigner, a.relayerSolana]),
      GUARDIAN.solana,
      USER.solana,
    ];
    const degen = [...ATTESTERS.map((a) => a.operator), GUARDIAN.address];
    for (const list of [evm, sol, degen]) expect(new Set(list).size).toBe(list.length);
    for (const a of evm) expect(a).toMatch(/^0x[0-9a-fA-F]{40}$/);
    for (const a of sol) expect(a).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    for (const a of degen) expect(a.startsWith('maw1')).toBe(true);
  });

  it('writes solana-keygen secrets (seed ‖ public key) and base58 like the CLI', () => {
    const seed = testSeed('x');
    const secret = solanaSecret(seed);
    expect(secret.slice(32)).toEqual(ed25519.getPublicKey(seed));
    expect(base58(new Uint8Array([0, 0, 1]))).toBe('112');
    expect(base58(new Uint8Array(32))).toBe('11111111111111111111111111111111');
  });
});

describe('stand genesis params', () => {
  const p = standParams();

  it('registers the three attesters with threshold 2 and the guardian', () => {
    expect(p.attesters).toHaveLength(3);
    expect(p.threshold).toBe(THRESHOLD);
    expect(p.guardian).toBe(GUARDIAN.address);
    expect(p.paused).toBe(false);
  });

  it('mirrors the local networks and assets of bridge.json', () => {
    const net = bridgeNetwork('local');
    expect(p.chains.map((c) => c.id)).toEqual(net.chains.map((c) => c.id));
    expect(p.assets).toHaveLength(net.assets.length);
    for (const c of p.chains) expect(c.bridge_address).not.toBe('');
  });

  it('shrinks only the ETH window so the limit scenarios finish quickly', () => {
    const eth = p.assets.find((a) => a.symbol === 'ETH');
    expect(eth?.daily_limit).toBe(STAND_ETH_DAILY.toString());
    expect(BigInt(eth?.max_per_tx ?? '0')).toBeLessThanOrEqual(STAND_ETH_DAILY);
    const net = bridgeNetwork('local');
    for (const a of p.assets.filter((x) => x.symbol !== 'ETH')) {
      const src = net.assets.find(
        (x) => x.chain === a.origin_chain && x.address === a.origin_address,
      );
      expect(a.daily_limit).toBe(src?.dailyLimit);
    }
  });
});

describe('attester env', () => {
  it('gives the guardian keys and auto-pause to attester 1 only', () => {
    const [one, two, three] = ATTESTERS.map((a) => attesterEnv(a, 'compose', {}));
    expect(one?.AUTO_PAUSE).toBe('true');
    expect(one?.GUARDIAN_MNEMONIC).toBe(GUARDIAN.mnemonic);
    for (const e of [two, three]) {
      expect(e?.AUTO_PAUSE).toBeUndefined();
      expect(e?.GUARDIAN_EVM_KEY).toBeUndefined();
    }
  });

  it('points compose attesters at service names and process attesters at the host', () => {
    const a = ATTESTERS[0]!;
    expect(attesterEnv(a, 'compose', {}).RPC_URL).toBe('http://degend:26657');
    const local = attesterEnv(a, 'process', { STAND_DATABASE_URL: 'postgres://x@127.0.0.1/db' });
    expect(local.DATABASE_URL).toBe('postgres://x@127.0.0.1/db');
    expect(local.METRICS_PORT).toBe('9471');
    expect(local.BRIDGE_RPC_EVM_LOCAL).toMatch(/^http:\/\/127\.0\.0\.1:/);
  });
});
