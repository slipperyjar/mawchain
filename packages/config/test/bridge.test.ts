import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BridgeConfigError, validateBridgeConfig } from '../scripts/lib/bridge.ts';
import { PACKAGE_DIR } from '../scripts/lib/config.ts';
import {
  BRIDGE,
  BRIDGE_NATIVE_ASSET,
  BRIDGE_RELEASE_DOMAIN,
  bridgeChain,
  bridgeExplorerAddress,
  bridgeExplorerTx,
  bridgeNetwork,
} from '../src/bridge.ts';
import type { BridgeConfig } from '../src/bridge.ts';

const base = JSON.parse(readFileSync(join(PACKAGE_DIR, 'bridge.json'), 'utf8')) as BridgeConfig;
const mutate = (fn: (c: BridgeConfig) => void): unknown => {
  const c = structuredClone(base);
  fn(c);
  return c;
};
const evm = (c: BridgeConfig, env: 'local' | 'testnet' = 'testnet') =>
  c.networks[env].chains.find((x) => x.kind === 'evm')!;
const sol = (c: BridgeConfig, env: 'local' | 'testnet' = 'testnet') =>
  c.networks[env].chains.find((x) => x.kind === 'solana')!;

describe('bridge.json validation', () => {
  it('accepts the committed bridge.json', () => {
    expect(() => validateBridgeConfig(base)).not.toThrow();
  });

  it.each<[string, (c: BridgeConfig) => void]>([
    ['unknown top-level key', (c) => void ((c as unknown as Record<string, unknown>).extra = 1)],
    [
      'missing environment',
      (c) => void delete (c.networks as Partial<BridgeConfig['networks']>).devnet,
    ],
    ['uppercase chain id', (c) => void (evm(c).id = 'Base-Sepolia')],
    ['unknown chain kind', (c) => void ((evm(c) as { kind: string }).kind = 'cosmos')],
    ['EVM chain without evmChainId', (c) => void delete evm(c).evmChainId],
    ['Solana chain with evmChainId', (c) => void (sol(c).evmChainId = 1)],
    ['Solana chain with confirmations', (c) => void (sol(c).confirmations = 32)],
    ['ws on an EVM chain', (c) => void (evm(c).ws = 'wss://example.org')],
    ['EVM bridge as base58', (c) => void (evm(c).bridgeAddress = sol(c, 'local').bridgeAddress)],
    ['Solana program as 0x', (c) => void (sol(c).bridgeAddress = evm(c, 'local').bridgeAddress)],
    ['local chain without a fixed address', (c) => void (evm(c, 'local').bridgeAddress = null)],
    ['duplicate chain id', (c) => void (sol(c).id = evm(c).id)],
    ['asset on an unknown chain', (c) => void (c.networks.testnet.assets[0]!.chain = 'mainnet')],
    [
      'duplicate asset',
      (c) => void c.networks.testnet.assets.push(structuredClone(c.networks.testnet.assets[0]!)),
    ],
    [
      'EVM asset with a Solana mint',
      (c) => void (c.networks.testnet.assets[0]!.address = BRIDGE_NATIVE_ASSET.solana),
    ],
    ['float amount', (c) => void (c.networks.testnet.assets[0]!.minAmount = '1.5')],
    ['zero amount', (c) => void (c.networks.testnet.assets[0]!.minAmount = '0')],
    [
      'minAmount above maxPerTx',
      (c) => {
        const a = c.networks.testnet.assets[0]!;
        a.minAmount = (BigInt(a.maxPerTx) + 1n).toString();
      },
    ],
    [
      'maxPerTx above dailyLimit',
      (c) => {
        const a = c.networks.testnet.assets[0]!;
        a.maxPerTx = (BigInt(a.dailyLimit) + 1n).toString();
      },
    ],
    [
      'Solana maxPerTx above u64',
      (c) => {
        const a = c.networks.testnet.assets.find((x) => x.chain === sol(c).id)!;
        a.maxPerTx = (2n ** 64n).toString();
        a.dailyLimit = (2n ** 65n).toString();
      },
    ],
    [
      'explorer template without a placeholder',
      (c) => void (evm(c).explorerTx = 'https://x.org/tx'),
    ],
    ['plain http faucet', (c) => void (evm(c).faucets = [{ label: 'Faucet', url: 'ftp://x' }])],
  ])('rejects %s', (_name, fn) => {
    expect(() => validateBridgeConfig(mutate(fn))).toThrow(BridgeConfigError);
  });
});

describe('bridge helpers', () => {
  it('derives the release domain from the code name', () => {
    expect(BRIDGE_RELEASE_DOMAIN).toBe('DEGEN_BRIDGE_V1');
    const vectors = JSON.parse(
      readFileSync(join(PACKAGE_DIR, 'vectors', 'bridge.json'), 'utf8'),
    ) as { domain: string };
    expect(vectors.domain).toBe(BRIDGE_RELEASE_DOMAIN);
  });

  it('every environment bridges one EVM and one Solana network', () => {
    for (const env of ['local', 'devnet', 'testnet'] as const) {
      const n = bridgeNetwork(env);
      expect(n.chains.map((c) => c.kind).sort()).toEqual(['evm', 'solana']);
      for (const c of n.chains)
        expect(
          n.assets.some((a) => a.chain === c.id && a.address === BRIDGE_NATIVE_ASSET[c.kind]),
        ).toBe(true);
    }
    expect(BRIDGE.unverified.length).toBeGreaterThan(0);
  });

  it('builds explorer links and returns null without an explorer', () => {
    const base = bridgeChain('base-sepolia', 'testnet')!;
    expect(bridgeExplorerTx(base, '0xabc')).toBe('https://sepolia.basescan.org/tx/0xabc');
    expect(bridgeExplorerAddress(base, '0xdef')).toBe('https://sepolia.basescan.org/address/0xdef');
    const local = bridgeChain('evm-local', 'local')!;
    expect(bridgeExplorerTx(local, '0xabc')).toBeNull();
    expect(bridgeChain('nope', 'local')).toBeNull();
  });
});
