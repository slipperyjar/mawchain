import { describe, expect, it } from 'vitest';
import { CHAIN, appUrl } from '@degen/config';
import { createLinks } from '../src/lib/links';

describe('canonical links (02 §8)', () => {
  const l = createLinks('local');
  const base = (app: Parameters<typeof appUrl>[0]) => appUrl(app, 'local').replace(/\/$/, '');

  it('builds every app URL from @degen/config', () => {
    expect(l.pump.token('ta1')).toBe(`${base('pump')}/t/ta1`);
    expect(l.trade.token('ta1')).toBe(`${base('trade')}/t/ta1`);
    expect(l.screener.embed('ta1')).toBe(`${base('screener')}/embed/ta1`);
    expect(l.scan.tx('ABC')).toBe(`${base('scan')}/tx/ABC`);
    expect(l.scan.block(42)).toBe(`${base('scan')}/block/42`);
    expect(l.nft.item('c1', '7')).toBe(`${base('nft')}/c/c1/7`);
    expect(l.hubStatus()).toBe(`${base('hub')}/status`);
  });

  it('encodes parameters and drops empty ones', () => {
    expect(l.swap.home({ in: 'udegen', out: 't/x y' })).toBe(
      `${base('swap')}/?in=udegen&out=t%2Fx%20y`,
    );
    expect(l.swap.home()).toBe(`${base('swap')}/`);
    expect(l.faucet()).toBe(`${base('faucet')}/`);
  });

  it('bridge deep link targets this chain', () => {
    expect(l.bridge({ from: 'solana', asset: 'SOL' })).toBe(
      `${base('bridge')}/?from=solana&to=${CHAIN.codename}&asset=SOL`,
    );
  });
});
