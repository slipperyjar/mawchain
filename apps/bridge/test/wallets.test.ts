import { describe, expect, it, vi } from 'vitest';
import type { Wallet } from '@wallet-standard/base';
import { chainById } from '../src/lib/networks.ts';
import { EvmDiscovery, type Eip1193Provider } from '../src/lib/evm.ts';
import { isSolanaWallet, walletChain } from '../src/lib/solana.ts';
import { humanizeError } from '../src/lib/errors.ts';

const provider = (): Eip1193Provider => ({ request: vi.fn(async () => null) });

describe('EIP-6963 discovery', () => {
  it('collects announced wallets, cleans names, adds a legacy injected one only once', () => {
    const legacy = provider();
    const win = Object.assign(new EventTarget(), { ethereum: legacy }) as unknown as Window & {
      ethereum?: Eip1193Provider;
    };
    const announced = provider();
    win.addEventListener('eip6963:requestProvider', () => {
      win.dispatchEvent(
        new CustomEvent('eip6963:announceProvider', {
          detail: { info: { uuid: 'u-1', name: 'Wallet‮ One​', rdns: 'x.y' }, provider: announced },
        }),
      );
    });
    const d = new EvmDiscovery(win);
    const seen = vi.fn();
    d.subscribe(seen);
    expect(d.list().map((w) => [w.id, w.name])).toEqual([
      ['u-1', 'Wallet One'],
      ['injected', 'Browser wallet'],
    ]);
    // the legacy provider announcing itself later replaces the generic entry
    win.dispatchEvent(
      new CustomEvent('eip6963:announceProvider', {
        detail: { info: { uuid: 'u-2', name: 'Two' }, provider: legacy },
      }),
    );
    expect(d.list().map((w) => w.id)).toEqual(['u-1', 'u-2']);
    // junk announcements are ignored
    win.dispatchEvent(
      new CustomEvent('eip6963:announceProvider', { detail: { info: {}, provider: legacy } }),
    );
    win.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: null }));
    expect(d.list()).toHaveLength(2);
    expect(seen).toHaveBeenCalled();
  });
});

describe('Wallet Standard', () => {
  const wallet = (chains: string[], features: string[]): Wallet =>
    ({
      version: '1.0.0',
      name: 'W',
      icon: 'data:image/svg+xml;base64,',
      chains,
      accounts: [],
      features: Object.fromEntries(features.map((f) => [f, {}])),
    }) as unknown as Wallet;

  it('keeps wallets that connect and sign Solana transactions', () => {
    expect(
      isSolanaWallet(wallet(['solana:devnet'], ['standard:connect', 'solana:signTransaction'])),
    ).toBe(true);
    expect(
      isSolanaWallet(
        wallet(['solana:devnet'], ['standard:connect', 'solana:signAndSendTransaction']),
      ),
    ).toBe(true);
    expect(isSolanaWallet(wallet(['solana:devnet'], ['standard:connect']))).toBe(false);
    expect(
      isSolanaWallet(wallet(['eip155:1'], ['standard:connect', 'solana:signTransaction'])),
    ).toBe(false);
  });

  it('maps configured networks to cluster ids', () => {
    expect(walletChain(chainById('solana-local')!)).toBe('solana:localnet');
    expect(walletChain({ ...chainById('solana-local')!, id: 'solana-devnet' })).toBe(
      'solana:devnet',
    );
  });
});

describe('errors', () => {
  it('names program errors and rejections', () => {
    expect(humanizeError(new Error('custom program error: 0x1770'))).toEqual({
      title: 'Bridge paused',
      hint: 'Transfers resume when the operators unpause it',
    });
    expect(humanizeError(new Error('custom program error: 0x7d6')).title).toBe(
      'Another deposit landed first',
    );
    expect(humanizeError(new Error('custom program error: 0x177e')).title).toBe('Limit reached');
    expect(humanizeError(Object.assign(new Error('nope'), { code: 4001 })).title).toBe(
      'Request rejected',
    );
    expect(humanizeError('plain').title).toBe('plain');
  });
});
