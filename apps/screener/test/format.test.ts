import { describe, expect, it } from 'vitest';
import { formatCompact, formatPrice, formatPriceParts } from '@degen/sdk/amount';

describe('small price formatting (03 §6)', () => {
  it('collapses long zero runs into a subscript count', () => {
    expect(formatPrice('0.00000004521')).toBe('0.0₇4521');
    expect(formatPriceParts('0.00000004521')).toMatchObject({ zeros: 7 });
  });

  it('keeps short zero runs readable and never shows exponent notation', () => {
    expect(formatPrice('0.0125')).toBe('0.0125');
    expect(formatPrice('0.000123')).toBe('0.000123');
    expect(formatPrice('0.000000000000000001')).not.toMatch(/e/i);
  });

  it('prints large values compactly', () => {
    expect(formatCompact('12500')).toBe('12.5K');
    expect(formatCompact('3400000')).toBe('3.4M');
  });
});
