import { describe, expect, it } from 'vitest';
import { DENOM } from '@degen/config';
import {
  intentFromSearch,
  parseLinkAmount,
  searchFromIntent,
  validateSwapSearch,
} from '../src/lib/deeplink.ts';
import { deriveTA } from '@degen/sdk';
import { parseDenomInput } from '../src/lib/tokens.ts';

const IBC = `ibc/${'AB'.repeat(32)}`;
const TA = deriveTA(new Uint8Array(20).fill(7), new Uint8Array(32).fill(1));

describe('deep links', () => {
  it('normalizes amounts from links', () => {
    expect(parseLinkAmount('1,5')).toBe('1.5');
    expect(parseLinkAmount('.25')).toBe('0.25');
    expect(parseLinkAmount('1e9')).toBe('');
    expect(parseLinkAmount('-1')).toBe('');
    expect(parseLinkAmount(12)).toBe('12');
    expect(parseLinkAmount({})).toBe('');
  });

  it('keeps only known keys', () => {
    expect(validateSwapSearch({ in: 'udegen', out: 7, amount: '2', evil: '<script>' })).toEqual({
      in: 'udegen',
      out: '7',
      amount: '2',
    });
  });

  it('opens on DEGEN when the link names no input', () => {
    expect(intentFromSearch({})).toEqual({ denomIn: DENOM.base, denomOut: null, amount: '' });
    expect(intentFromSearch({ out: DENOM.base })).toEqual({
      denomIn: null,
      denomOut: DENOM.base,
      amount: '',
    });
  });

  it('drops the output when both sides are the same', () => {
    expect(intentFromSearch({ in: 'udegen', out: 'DEGEN' }).denomOut).toBeNull();
  });

  it('round-trips the form state', () => {
    const intent = { denomIn: DENOM.base, denomOut: IBC, amount: '3' };
    expect(intentFromSearch(searchFromIntent(intent))).toEqual(intent);
  });

  it('accepts denoms, bare TAs and display names', () => {
    expect(parseDenomInput('DEGEN')).toBe(DENOM.base);
    expect(parseDenomInput(IBC.toLowerCase())).toBe(IBC);
    expect(parseDenomInput('ibc/abc')).toBeNull();
    expect(parseDenomInput('nonsense')).toBeNull();
    expect(parseDenomInput('')).toBeNull();
    expect(parseDenomInput(TA)).toBe(`t/${TA}`);
    expect(parseDenomInput(`t/${TA.toUpperCase()}`)).toBe(`t/${TA}`);
  });
});
