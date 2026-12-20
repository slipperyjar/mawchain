import { describe, expect, it } from 'vitest';
import { BECH32 } from '@degen/config';
import {
  MINUS,
  amountToInput,
  formatAmount,
  formatBps,
  formatChange,
  formatCompact,
  formatFull,
  formatHeight,
  formatPct,
  formatPrice,
  formatPriceParts,
  formatTimeAgo,
  parseAmountInput,
  sanitizeAmountTyping,
  shortAddress,
  shortHash,
  toSubscript,
} from '../src/lib/format';

describe('formatPrice (03 §5: subscript zeros, truncation)', () => {
  it('collapses 4+ leading zeros into a subscript count', () => {
    expect(formatPrice('0.000004231')).toBe('0.0₅4231');
    expect(formatPriceParts('0.000004231')).toEqual({ sign: '', int: '0', zeros: 5, frac: '4231' });
    expect(formatPrice('0.0000009999')).toBe('0.0₆9999');
  });

  it('keeps up to 3 leading zeros in place with 4 significant digits', () => {
    expect(formatPrice('0.00042311')).toBe('0.0004231');
    expect(formatPrice('0.0042311')).toBe('0.004231');
  });

  it('uses 2–4 fraction digits between 1 and 1000 and 2 above', () => {
    expect(formatPrice('1.5')).toBe('1.50');
    expect(formatPrice('12.3456789')).toBe('12.3456');
    expect(formatPrice('1234.5678')).toBe('1,234.56');
    expect(formatPrice('123456789.987')).toBe('123,456,789.98');
  });

  it('truncates toward zero instead of rounding up', () => {
    expect(formatPrice('999.99999')).toBe('999.9999');
    expect(formatPrice('0.0000042319')).toBe('0.0₅4231');
  });

  it('handles zero, negatives and JS numbers at the chart boundary', () => {
    expect(formatPrice('0')).toBe('0');
    expect(formatPrice('-0.000004231')).toBe(`${MINUS}0.0₅4231`);
    expect(formatPrice(0.000004231)).toBe('0.0₅4231');
  });

  it('renders subscript digits', () => {
    expect(toSubscript(12)).toBe('₁₂');
  });
});

describe('formatCompact', () => {
  it.each([
    ['0', '0'],
    ['0.004', '<0.01'],
    ['999', '999'],
    ['1000', '1K'],
    ['1234', '1.23K'],
    ['12345', '12.3K'],
    ['999999', '999K'],
    ['1000000', '1M'],
    ['1020000000', '1.02B'],
    ['1234567890123', '1.23T'],
    ['-4500', `${MINUS}4.5K`],
  ])('%s → %s', (input, out) => {
    expect(formatCompact(input)).toBe(out);
  });

  it('accepts bigint', () => {
    expect(formatCompact(1234n)).toBe('1.23K');
  });
});

describe('formatChange / formatPct / formatBps', () => {
  it('signs and colours changes, true minus sign', () => {
    expect(formatChange('12.4')).toEqual({ text: '+12.4%', dir: 'up' });
    expect(formatChange('-3.12')).toEqual({ text: `${MINUS}3.1%`, dir: 'down' });
    expect(formatChange('0.04')).toEqual({ text: '0.0%', dir: 'flat' });
  });

  it('formats percents and basis points truncated', () => {
    expect(formatPct('12.345')).toBe('12.3%');
    expect(formatBps(6425)).toBe('64%');
    expect(formatBps(6425, 2)).toBe('64.25%');
    expect(formatBps(50, 2)).toBe('0.50%');
  });
});

describe('amounts: base units ↔ display (02 §1.1)', () => {
  it('formats by decimals, truncated', () => {
    expect(formatAmount('1500000', 6)).toBe('1.5');
    expect(formatAmount('123456789', 6)).toBe('123.4567');
    expect(formatAmount('1', 6)).toBe('0.000001');
    expect(formatAmount('0', 6)).toBe('0');
    expect(formatAmount('250000000', 6)).toBe('250');
    expect(formatAmount(12345678901234567890n, 18)).toBe('12.3456');
    expect(formatAmount('1000000000000', 6, { compact: true })).toBe('1M');
  });

  it('parses user input into exact base units or null', () => {
    expect(parseAmountInput('1.5', 6)).toBe(1_500_000n);
    expect(parseAmountInput('.5', 6)).toBe(500_000n);
    expect(parseAmountInput('1.', 6)).toBe(1_000_000n);
    expect(parseAmountInput('00012', 6)).toBe(12_000_000n);
    for (const bad of ['', 'abc', '1,000', '1e5', '-1', '0.0000001']) {
      expect(parseAmountInput(bad, 6), bad).toBeNull();
    }
  });

  it('round-trips base units through the input format', () => {
    for (const v of ['1', '1500000', '1000000', '123456789012']) {
      expect(parseAmountInput(amountToInput(v, 6), 6)).toBe(BigInt(v));
    }
  });

  it('sanitizes typing: one dot, max decimals, digits only', () => {
    expect(sanitizeAmountTyping('1.2345678', 6)).toBe('1.234567');
    expect(sanitizeAmountTyping('abc1.2', 6)).toBe('1.2');
    expect(sanitizeAmountTyping('1..2', 6)).toBe('1.2');
    expect(sanitizeAmountTyping(',5', 6)).toBe('.5');
    expect(sanitizeAmountTyping('01', 6)).toBe('1');
  });
});

describe('time, addresses, heights', () => {
  const now = Date.UTC(2026, 11, 8, 12);
  it.each([
    [0, '0s'],
    [4_000, '4s'],
    [60_000, '1m'],
    [3_599_000, '59m'],
    [3_600_000, '1h'],
    [2 * 86_400_000, '2d'],
    [40 * 86_400_000, '5w'],
    [400 * 86_400_000, '1y'],
    [-5_000, '0s'],
  ])('%i ms ago → %s', (ms, out) => {
    expect(formatTimeAgo(now - ms, now)).toBe(out);
  });

  it('shortens addresses keeping the prefix and hashes', () => {
    const addr = `${BECH32.prefix}1qpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9`;
    expect(shortAddress(addr)).toBe(`${BECH32.prefix}1qpzr…zry9`);
    expect(shortHash('ABCDEF0123456789ABCDEF')).toBe('ABCDEF…CDEF');
    expect(formatHeight(1204331)).toBe('1,204,331');
    expect(formatFull('1234567.1234567')).toBe('1,234,567.123456');
  });
});
