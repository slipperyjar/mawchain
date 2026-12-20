import { describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { BECH32, BRAND, bridgeNetwork } from '@degen/config';
import { toBech32 } from '@degen/sdk/address';
import { moduleAddress, toEmojiAddress } from '@degen/sdk/core';
import { bridgeTA } from '@degen/sdk/ta';
import {
  intentFromSearch,
  parseLinkAmount,
  searchFromIntent,
  validateBridgeSearch,
} from '../src/lib/deeplink.ts';
import { ATTEST_ROUND_MS, etaMs, formatEta, formatWait } from '../src/lib/eta.ts';
import {
  addressFamily,
  checkAmount,
  checkRecipient,
  maxAmount,
  GAS_RESERVE,
  type AssetLimits,
} from '../src/lib/form.ts';
import { assetByTA, assetsOf, chainById, externalChains, findAsset } from '../src/lib/networks.ts';

// Tests run with the local environment of bridge.json (vitest: no Vite mode → local).
const evm = chainById('evm-local')!;
const solana = chainById('solana-local')!;
const usdc = findAsset('evm-local', 'USDC')!;
const eth = findAsset('evm-local', 'ETH')!;
const alice = toBech32(new Uint8Array(20).fill(1));
const ta = bridgeTA('evm-local', usdc.address);

describe('networks', () => {
  it('lists the configured networks and assets with their wrapped tokens', () => {
    expect(externalChains().map((c) => c.id)).toEqual(bridgeNetwork().chains.map((c) => c.id));
    expect(assetsOf('evm-local').map((a) => a.symbol)).toEqual(['ETH', 'USDC']);
    expect(usdc.ta).toBe(ta);
    expect(usdc.denom).toBe(`t/${ta}`);
    expect(eth.native).toBe(true);
    expect(usdc.native).toBe(false);
    expect(findAsset('solana-local', 'sol')?.native).toBe(true);
    expect(findAsset('evm-local', usdc.address)).toBe(usdc);
    expect(assetByTA(`t/${ta}`)).toBe(usdc);
    expect(assetByTA(alice)).toBeNull();
    expect(assetsOf('nope')).toEqual([]);
  });
});

describe('deep links (02 §8)', () => {
  it('keeps well-formed keys only', () => {
    expect(
      validateBridgeSearch({ from: 'EVM-LOCAL', to: 'degen', asset: 'USDC', amount: '1,5', x: 1 }),
    ).toEqual({
      from: 'evm-local',
      to: 'degen',
      asset: 'USDC',
      amount: '1.5',
    });
    expect(validateBridgeSearch({ from: '<script>', asset: 'a b', amount: '-1' })).toEqual({});
    expect(parseLinkAmount('.5')).toBe('0.5');
    expect(parseLinkAmount('1e5')).toBe('');
  });

  it('maps from/to to a direction and an external network', () => {
    expect(intentFromSearch({ from: 'evm-local', to: 'degen', asset: 'usdc' })).toEqual({
      dir: 'in',
      chain: 'evm-local',
      asset: usdc.key,
      amount: '',
    });
    expect(
      intentFromSearch({ from: 'degen', to: 'solana-local', asset: 'SOL', amount: '2' }),
    ).toMatchObject({
      dir: 'out',
      chain: 'solana-local',
      amount: '2',
    });
    // unknown networks and assets fall back to the first network and its first asset
    expect(intentFromSearch({ from: 'mars', asset: 'DOGE' })).toEqual({
      dir: 'in',
      chain: externalChains()[0]!.id,
      asset: null,
      amount: '',
    });
    expect(
      searchFromIntent({ dir: 'out', chain: 'evm-local', asset: null, amount: '3' }, 'USDC'),
    ).toEqual({
      from: 'degen',
      to: 'evm-local',
      asset: 'USDC',
      amount: '3',
    });
  });
});

describe('recipient checks', () => {
  const lower = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
  it('deposits need a Degen wallet; other networks are named', () => {
    expect(checkRecipient('in', evm, alice)).toEqual({ ok: true, address: alice, note: null });
    expect(checkRecipient('in', evm, lower)).toEqual({
      ok: false,
      error: `This is an EVM address. Enter a ${BRAND.short} wallet (${BECH32.accAddr}1…)`,
    });
    expect(checkRecipient('in', evm, 'So11111111111111111111111111111111111111112')).toMatchObject({
      ok: false,
      error: expect.stringContaining('Solana address'),
    });
    expect(checkRecipient('in', evm, ta)).toMatchObject({
      ok: false,
      error: expect.stringContaining('token address'),
    });
    expect(checkRecipient('in', evm, '')).toMatchObject({ ok: false });
    // Module accounts are 20-byte addresses with no key: x/bridge cannot mint to them.
    expect(checkRecipient('in', evm, moduleAddress('treasury'))).toMatchObject({
      ok: false,
      error: expect.stringContaining('protocol account'),
    });
    expect(checkRecipient('in', evm, toEmojiAddress(moduleAddress('bridge')))).toMatchObject({
      ok: false,
    });
  });

  it('deposits take an emoji address and name the address it stands for', () => {
    const emoji = toEmojiAddress(alice);
    expect(checkRecipient('in', evm, emoji)).toEqual({
      ok: true,
      address: alice,
      note: `Emoji address → ${alice}`,
    });
    expect(checkRecipient('in', evm, [...emoji].slice(1).join(''))).toEqual({
      ok: false,
      error: 'That emoji address has a typo or belongs to another network',
    });
    expect(checkRecipient('out', evm, emoji)).toEqual({
      ok: false,
      error: `This is a ${BRAND.short} emoji address; the destination is Local EVM`,
    });
  });

  it('EVM withdrawals: checksummed, refuses bad checksums and burn addresses', () => {
    expect(checkRecipient('out', evm, lower)).toEqual({
      ok: true,
      address: getAddress(lower),
      note: 'Converted to the checksummed form',
    });
    expect(checkRecipient('out', evm, getAddress(lower))).toEqual({
      ok: true,
      address: getAddress(lower),
      note: null,
    });
    const broken = getAddress(lower).replace('a', 'A').replace('E', 'e');
    expect(checkRecipient('out', evm, broken)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Checksum'),
    });
    expect(checkRecipient('out', evm, '0x0000000000000000000000000000000000000000')).toMatchObject({
      ok: false,
    });
    expect(checkRecipient('out', evm, evm.bridgeAddress!)).toMatchObject({ ok: false });
    expect(checkRecipient('out', evm, alice)).toEqual({
      ok: false,
      error: `This is a ${BRAND.short} address; the destination is Local EVM`,
    });
  });

  it('Solana withdrawals: base58 32-byte keys, not the system address', () => {
    const key = 'HvMTjswZ5rN3hn6wNrQpTE3hhf75FoSxWMLfdWzvmkcc';
    expect(addressFamily(key)).toBe('solana');
    expect(
      checkRecipient('out', solana, 'ESXu4RnNyRPyzVYEmA23TgQ5bHpyuD7waoMX6idMJv5g'),
    ).toMatchObject({ ok: true });
    expect(checkRecipient('out', solana, '11111111111111111111111111111111')).toMatchObject({
      ok: false,
    });
    expect(checkRecipient('out', solana, solana.bridgeAddress!)).toMatchObject({ ok: false });
    expect(checkRecipient('out', solana, lower)).toMatchObject({
      ok: false,
      error: expect.stringContaining('EVM'),
    });
    expect(checkRecipient('out', solana, 'not-base58-0OIl')).toMatchObject({ ok: false });
  });
});

describe('amount checks', () => {
  const limits: AssetLimits = {
    enabled: true,
    min: 1_000_000n,
    maxPerTx: 10_000_000_000n,
    dailyLimit: 100_000_000_000n,
    remaining: 5_000_000n,
    nextRelease: null,
  };
  const base = { dir: 'in' as const, asset: usdc, limits, balance: 50_000_000n };
  it('parses base units without floats and checks min, max, balance', () => {
    expect(checkAmount({ ...base, text: '' })).toEqual({ ok: false, amount: null, error: null });
    expect(checkAmount({ ...base, text: 'abc' })).toMatchObject({
      ok: false,
      error: 'Enter a valid amount',
    });
    expect(checkAmount({ ...base, text: '0' })).toMatchObject({ ok: false });
    expect(checkAmount({ ...base, text: '0.5' })).toMatchObject({
      ok: false,
      error: 'Minimum is 1 USDC',
    });
    expect(checkAmount({ ...base, text: '20000' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('Maximum'),
    });
    expect(checkAmount({ ...base, text: '60' })).toMatchObject({
      ok: false,
      error: 'Not enough USDC',
    });
    expect(checkAmount({ ...base, text: '1.000001' })).toEqual({
      ok: true,
      amount: 1_000_001n,
      queued: false,
      warning: null,
    });
  });

  it('over the daily window: a deposit queues, a withdrawal is refused', () => {
    const r = checkAmount({ ...base, text: '6' });
    expect(r).toMatchObject({ ok: true, amount: 6_000_000n, queued: true });
    expect(checkAmount({ ...base, dir: 'out', text: '6' })).toMatchObject({
      ok: false,
      error: "Over today's limit: 5 USDC left",
    });
    expect(
      checkAmount({ ...base, text: '2', limits: { ...limits, enabled: false } }),
    ).toMatchObject({
      ok: false,
      error: 'USDC deposits are switched off',
    });
  });

  it('MAX keeps a fee reserve for native deposits and respects the caps', () => {
    expect(maxAmount('in', 'evm', eth, 10n ** 18n, null)).toBe(10n ** 18n - GAS_RESERVE.evm);
    expect(maxAmount('in', 'evm', eth, 1n, null)).toBe(0n);
    expect(maxAmount('in', 'evm', usdc, 50_000_000n, { ...limits, maxPerTx: 20_000_000n })).toBe(
      20_000_000n,
    );
    expect(maxAmount('out', 'evm', usdc, 50_000_000n, limits)).toBe(5_000_000n);
    expect(maxAmount('in', 'evm', usdc, null, limits)).toBeNull();
  });
});

describe('eta', () => {
  it('adds source finality, an attester round and Degen blocks', () => {
    expect(etaMs('in', evm, 2000)).toBe(
      evm.confirmations * evm.blockTimeMs + ATTEST_ROUND_MS + 2000,
    );
    expect(etaMs('in', solana, 0)).toBe(32 * solana.blockTimeMs + ATTEST_ROUND_MS + 2000);
    expect(etaMs('out', evm, 1000)).toBeGreaterThan(ATTEST_ROUND_MS);
    expect(formatEta(17_000)).toBe('about 15 s');
    expect(formatEta(130_000)).toBe('about 2 min');
    expect(formatEta(3 * 3600_000)).toBe('about 3 h');
    expect(formatWait(-1)).toBe('now');
    expect(formatWait(61 * 60_000)).toBe('in 1 h 1 min');
    expect(formatWait(5 * 60_000)).toBe('in 5 min');
  });
});
