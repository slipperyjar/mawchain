import { describe, expect, it } from 'vitest';
import { balanceChanges, parseCoins } from '../src/balance-changes.ts';

const ev = (type: string, attrs: Array<[string, string]>) => ({
  type,
  attributes: attrs.map(([key, value]) => ({ key, value })),
});

describe('balance changes from simulate events', () => {
  it('parses coin lists with token denoms', () => {
    expect(parseCoins('10udegen,5t/maw1abc,3amm/1')).toEqual([
      { denom: 'udegen', amount: 10n },
      { denom: 't/maw1abc', amount: 5n },
      { denom: 'amm/1', amount: 3n },
    ]);
  });

  it('nets spends and receipts of the signer and adds back the simulated fee', () => {
    const me = 'maw1me';
    const events = [
      ev('coin_spent', [
        ['spender', me],
        ['amount', '1udegen'],
      ]), // simulated fee
      ev('coin_spent', [
        ['spender', me],
        ['amount', '2500000udegen'],
      ]),
      ev('coin_received', [
        ['receiver', 'maw1curve'],
        ['amount', '2500000udegen'],
      ]),
      ev('coin_received', [
        ['receiver', me],
        ['amount', '1000t/maw1pepe'],
      ]),
      ev('coin_spent', [
        ['spender', 'maw1other'],
        ['amount', '9udegen'],
      ]),
      ev('transfer', [
        ['recipient', me],
        ['amount', '999udegen'],
      ]),
    ];
    expect(balanceChanges(events, me, [{ denom: 'udegen', amount: '1' }])).toEqual([
      { denom: 't/maw1pepe', amount: '1000' },
      { denom: 'udegen', amount: '-2500000' },
    ]);
  });

  it('pairs amounts with parties inside merged events', () => {
    const me = 'maw1me';
    const merged = ev('coin_received', [
      ['receiver', 'maw1x'],
      ['amount', '5udegen'],
      ['receiver', me],
      ['amount', '7udegen'],
    ]);
    expect(balanceChanges([merged], me)).toEqual([{ denom: 'udegen', amount: '7' }]);
  });
});
