import { describe, expect, it } from 'vitest';
import { DAY_MS, dateText, isExpiringSoon, tsToMs, untilText } from '../src/lib/time';

describe('time helpers', () => {
  it('converts proto timestamps without float drift', () => {
    expect(tsToMs({ seconds: '1797206400', nanos: 500_000_000 })).toBe(1_797_206_400_500);
    expect(tsToMs({ seconds: 'x', nanos: 0 })).toBeNull();
    expect(tsToMs(undefined)).toBeNull();
  });

  it('words the time left', () => {
    const now = 1_000_000_000_000;
    expect(untilText(now, now)).toBe('now');
    expect(untilText(now - 1, now)).toBe('now');
    expect(untilText(now + 30_000, now)).toBe('in 1 minute');
    expect(untilText(now + 12 * 60_000, now)).toBe('in 12 minutes');
    expect(untilText(now + 5 * 3_600_000, now)).toBe('in 5 hours');
    expect(untilText(now + 23 * DAY_MS, now)).toBe('in 23 days');
  });

  it('formats dates in UTC', () => {
    expect(dateText(Date.UTC(2027, 11, 9, 23, 59))).toBe('Dec 9, 2027');
  });

  it('highlights names expiring within 30 days', () => {
    const now = 0;
    expect(isExpiringSoon(29 * DAY_MS, now)).toBe(true);
    expect(isExpiringSoon(31 * DAY_MS, now)).toBe(false);
  });
});
