import { describe, expect, it } from 'vitest';
import {
  baseToDec,
  compareDec,
  fromScaled,
  mulDec,
  numberToPlain,
  parseDec,
  toScaled,
} from '../src/lib/decimal';

describe('decimal helpers (strings + BigInt, no float money)', () => {
  it('parses Dec strings and rejects garbage', () => {
    expect(parseDec('-12.5000')).toMatchObject({ neg: true, int: '12', frac: '5' });
    expect(parseDec('abc')).toBeNull();
  });

  it('expands JS numbers without exponent notation', () => {
    expect(numberToPlain(1e-7)).toBe('0.0000001');
    expect(numberToPlain(4.298e-6)).toBe('0.000004298');
  });

  it('compares by value, not by text', () => {
    expect(compareDec('0.1', '0.10')).toBe(0);
    expect(compareDec('-1', '0')).toBe(-1);
    expect(compareDec('10', '9.99')).toBe(1);
  });

  it('scales and multiplies exactly', () => {
    expect(toScaled('1.23456', 2)).toBe(123n);
    expect(fromScaled(98505n, 4)).toBe('9.8505');
    expect(mulDec('0.000004231', '1.5')).toBe('0.0000063465');
    expect(baseToDec('1500000', 6)).toBe('1.5');
  });
});
