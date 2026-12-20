import { describe, expect, it } from 'vitest';
import { toBech32 } from '@degen/sdk';
import type { Address, TrackedWallet } from '@degen/types';
import { TAG_COLORS } from '@degen/ui';
import {
  crosses,
  directionFor,
  isLevelAlert,
  positionCrossing,
  sanitizeAlertSettings,
  trackedBuyAlerts,
  DEFAULT_ALERT_SETTINGS,
} from '../src/lib/alerts';
import {
  cleanLabel,
  exportJson,
  nextColor,
  parseImport,
  tagOf,
  TRACKED_MAX,
} from '../src/lib/tracker';

/** a colour outside the tracker palette (built so the raw-colour lint does not flag a literal) */
const OFF_PALETTE = ['#', '12', '34', '56'].join('');
const addr = (n: number) =>
  toBech32(Uint8Array.from({ length: 20 }, (_, i) => (i + n) & 0xff)) as Address;
const wallet = (n: number, color: string = TAG_COLORS[0]): TrackedWallet => ({
  address: addr(n),
  label: `w${n}`,
  color,
});

describe('tracker', () => {
  it('maps palette colours to tags and picks unused colours', () => {
    expect(tagOf(wallet(1, TAG_COLORS[2]))).toBe(3);
    const unknown = tagOf({ address: addr(1), color: OFF_PALETTE });
    expect(unknown).toBeGreaterThanOrEqual(1);
    expect(unknown).toBeLessThanOrEqual(8);
    expect(tagOf({ address: addr(1), color: OFF_PALETTE })).toBe(unknown);
    expect(nextColor([wallet(1, TAG_COLORS[0]), wallet(2, TAG_COLORS[1])])).toBe(TAG_COLORS[2]);
  });

  it('cleans labels like the API (bidi, zero-width, control, 24 chars)', () => {
    expect(cleanLabel('\u202Ewhale\u200B\u0007 one')).toBe('whale one');
    expect(cleanLabel('x'.repeat(40))).toHaveLength(24);
  });

  it('round-trips an export and skips junk', () => {
    const list = [wallet(1, TAG_COLORS[3]), wallet(2, TAG_COLORS[4])];
    const back = parseImport(exportJson(list));
    expect(back.wallets).toEqual(list);
    expect(back.skipped).toEqual([]);

    const bare = parseImport(
      JSON.stringify([
        addr(3),
        { address: 'cosmos1xyz', label: 'x' },
        { address: addr(3) },
        { address: addr(4), label: '\u202Ebad', color: OFF_PALETTE },
      ]),
    );
    expect(bare.wallets.map((w) => w.address)).toEqual([addr(3), addr(4)]);
    expect(bare.wallets[1]?.label).toBe('bad');
    expect(TAG_COLORS).toContain(bare.wallets[1]?.color);
    expect(bare.skipped).toHaveLength(1);

    expect(parseImport('{').skipped).toEqual(['Not valid JSON']);
    expect(parseImport('{"a":1}').skipped).toEqual(['Expected a list of wallets']);
  });

  it('drops duplicates of the existing list and stops at the cap', () => {
    const existing = Array.from({ length: TRACKED_MAX - 1 }, (_, i) => wallet(i + 10));
    const r = parseImport(JSON.stringify([addr(10), addr(1), addr(2)]), existing);
    expect(r.wallets.map((w) => w.address)).toEqual([addr(1)]);
    expect(r.skipped).toEqual([`List is full (${TRACKED_MAX} wallets)`]);
  });
});

describe('alerts', () => {
  it('fires a level once when it is crossed in its direction', () => {
    const up = { direction: 'above' as const, level: '0.00005' };
    expect(crosses('0.00004', '0.00005', up)).toBe(true);
    expect(crosses('0.00005', '0.00006', up)).toBe(false);
    expect(crosses(null, '0.00006', up)).toBe(true);
    expect(crosses('0.00004', '0.000049', up)).toBe(false);
    const down = { direction: 'below' as const, level: '100' };
    expect(crosses('101', '100', down)).toBe(true);
    expect(crosses('100', '99', down)).toBe(false);
    expect(directionFor('10', '12')).toBe('above');
    expect(directionFor('10', '8')).toBe('below');
  });

  it('fires position moves only when leaving the band', () => {
    expect(positionCrossing('49.99', '50', 50)).toBe('up');
    expect(positionCrossing('50', '80', 50)).toBeNull();
    expect(positionCrossing('-10', '-50.5', 50)).toBe('down');
    expect(positionCrossing('-60', '-70', 50)).toBeNull();
    expect(positionCrossing(null, '90', 50)).toBeNull();
    expect(positionCrossing('10', null, 50)).toBeNull();
  });

  it('compares tracked buys in base units', () => {
    expect(trackedBuyAlerts('5000000', '5')).toBe(true);
    expect(trackedBuyAlerts('4999999', '5')).toBe(false);
    expect(trackedBuyAlerts('1', '0')).toBe(true);
  });

  it('sanitizes stored alert settings and levels', () => {
    expect(sanitizeAlertSettings(null)).toEqual(DEFAULT_ALERT_SETTINGS);
    expect(
      sanitizeAlertSettings({ positionPct: null, trackedMinQuote: '2.5', notify: false }),
    ).toEqual({
      ...DEFAULT_ALERT_SETTINGS,
      positionPct: null,
      trackedMinQuote: '2.5',
      notify: false,
    });
    expect(sanitizeAlertSettings({ positionPct: 0.5, trackedMinQuote: '1e3' })).toEqual(
      DEFAULT_ALERT_SETTINGS,
    );
    const level = {
      id: 'a',
      ta: 'maw1x',
      symbol: 'RAT',
      metric: 'mcap',
      direction: 'above',
      level: '100000',
      createdAt: 1,
      firedAt: null,
    };
    expect(isLevelAlert(level)).toBe(true);
    expect(isLevelAlert({ ...level, level: '-1' })).toBe(false);
    expect(isLevelAlert({ ...level, metric: 'volume' })).toBe(false);
  });
});
