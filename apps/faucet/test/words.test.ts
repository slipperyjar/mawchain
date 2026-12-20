import { describe, expect, it } from 'vitest';
import type { FaucetDenyReason } from '@degen/types';
import { STEP_REASONS, formatCountdown, reasonText, xResultText } from '../src/lib/words';

const LIMITS = { minXAgeDays: 30, cooldownHours: 24, ipPerDay: 3 };
const ALL: FaucetDenyReason[] = [
  'NO_SESSION',
  'SESSION_MISMATCH',
  'X_NOT_LINKED',
  'X_TOO_NEW',
  'COOLDOWN',
  'IP_LIMIT',
  'GLOBAL_LIMIT',
  'CAPTCHA_FAILED',
  'BAD_ADDRESS',
  'DRY',
  'PAUSED',
  'NOT_CONFIGURED',
];

describe('reasonText', () => {
  it('has plain words for every refusal, never the raw code', () => {
    for (const r of ALL) {
      const t = reasonText(r, LIMITS);
      expect(t.length).toBeGreaterThan(10);
      expect(t).not.toContain(r);
    }
  });

  it('uses the spec wording and the live limits', () => {
    expect(reasonText('DRY', LIMITS)).toBe('Faucet is dry — try later.');
    expect(reasonText('X_TOO_NEW', { ...LIMITS, minXAgeDays: 45 })).toBe(
      'X account too new: it must be at least 45 days old.',
    );
    expect(reasonText('IP_LIMIT', LIMITS)).toContain('3 a day');
  });

  it('leaves session and X reasons to their own steps', () => {
    expect([...STEP_REASONS].sort()).toEqual(['NO_SESSION', 'SESSION_MISMATCH', 'X_NOT_LINKED']);
  });
});

describe('xResultText', () => {
  it('maps every redirect code of 02 §6', () => {
    expect(xResultText('linked', null)).toEqual({ ok: true, text: 'X account linked.' });
    for (const r of ['state', 'denied', 'signin', 'taken', 'failed', 'not_configured', null]) {
      expect(xResultText('error', r).ok).toBe(false);
    }
    expect(xResultText('error', 'taken').text).toContain('another address');
  });
});

describe('formatCountdown', () => {
  it('reads like a timer', () => {
    expect(formatCountdown(45_000)).toBe('45s');
    expect(formatCountdown(12 * 60_000 + 5_000)).toBe('12m 05s');
    expect(formatCountdown(5 * 3_600_000 + 3 * 60_000)).toBe('5h 03m');
    expect(formatCountdown(-1)).toBe('0s');
    expect(formatCountdown(1)).toBe('1s');
  });
});
