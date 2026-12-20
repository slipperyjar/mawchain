import { describe, expect, it } from 'vitest';
import { toBech32 } from '@degen/sdk/address';
import { ch, parseChannel } from '../src/channels.ts';

const acc = toBech32(new Uint8Array(20).fill(1));
const ta = toBech32(new Uint8Array(32).fill(2));
const hash = 'ab'.repeat(32);

describe('parseChannel (02 §4)', () => {
  it('accepts every channel kind', () => {
    for (const c of [
      'status',
      'blocks',
      'tokens:new',
      `token:${ta}`,
      `trades:${ta}`,
      `candles:${ta}:1m`,
      `candles:${ta}:1s`,
      'pulse:new',
      'pulse:stretch',
      'pulse:migrated',
      `wallet:${acc}`,
      `trades:wallet:${acc}`,
      'pool:1',
      `nft:${ta}`,
    ])
      expect(parseChannel(c)).toBe(c);
    expect(parseChannel(`tx:${hash}`)).toBe(`tx:${hash.toUpperCase()}`);
    expect(ch.tx(hash)).toBe(`tx:${hash.toUpperCase()}`);
  });

  it('rejects wrong address kinds and junk', () => {
    for (const c of [
      `token:${acc}`,
      `wallet:${ta}`,
      `trades:wallet:${ta}`,
      `candles:${ta}:2m`,
      'pulse:old',
      'pool:0',
      'pool:01',
      `nft:${acc}`,
      'tx:zz',
      'nope',
      '',
      42,
      null,
      `token:${ta}${'x'.repeat(200)}`,
    ])
      expect(parseChannel(c)).toBeNull();
  });
});
