import { describe, expect, it } from 'vitest';
import { cleanMultiline, normAmount, normDec } from '../src/dto.ts';
import { decodeCursor, encodeCursor } from '../src/queries.ts';

describe('dto helpers', () => {
  it('cleanMultiline strips control, bidi and zero-width characters', () => {
    expect(cleanMultiline('hi‮there​\u0007\nline 2', 100)).toBe('hithere\nline 2');
    expect(cleanMultiline('   ', 10)).toBeNull();
    expect(cleanMultiline(null, 10)).toBeNull();
    expect(cleanMultiline('abcdef', 3)?.length).toBeLessThanOrEqual(3);
  });

  it('normalizes numeric strings', () => {
    expect(normAmount('000123')).toBe('123');
    expect(normAmount(null)).toBe('0');
    expect(normAmount(5n)).toBe('5');
    expect(normDec('1.500000')).toBe('1.5');
    expect(normDec('2.000')).toBe('2');
  });

  it('cursors round-trip and reject tampering', () => {
    const c = encodeCursor(['0.5', 12]);
    expect(decodeCursor<[string, number]>(c, ['s', 'n'])).toEqual(['0.5', 12]);
    expect(() => decodeCursor(c, ['n', 'n'])).toThrow();
    expect(() => decodeCursor('not-base64-json', ['n'])).toThrow();
    expect(decodeCursor(undefined, ['n'])).toBeNull();
  });
});
