import { describe, expect, it } from 'vitest';
import type { Candle } from '@degen/types';
import { priceAt, RANGE, sumHistories, valueHistory } from '../src/lib/history';
import {
  DEFAULT_PREFS,
  DEFAULT_TERMINAL,
  normalizeTerminal,
  PULSE_FILTERS_MAX_BYTES,
  sanitizePrefs,
  slippageFor,
} from '../src/state/settings';

const H = 3_600_000;
const candle = (t: number, c: string): Candle => ({ t, o: c, h: c, l: c, c, v: '0', n: 1 });

describe('value history', () => {
  it('finds the close at or before a time', () => {
    const cs = [candle(10, '1'), candle(20, '2'), candle(30, '3')];
    expect(priceAt(cs, 5)).toBeNull();
    expect(priceAt(cs, 10)).toBe('1');
    expect(priceAt(cs, 29)).toBe('2');
    expect(priceAt(cs, 99)).toBe('3');
    expect(priceAt([], 99)).toBeNull();
  });

  it('walks balances back through activity and fees', () => {
    const now = 24 * H;
    // now: 100 DEGEN and 1 000 TOK (6 decimals) at 0.5 DEGEN each
    // 2 h ago it bought the 1 000 TOK for 400 DEGEN (fee 0.01), 10 h ago it received 500 DEGEN
    const out = valueHistory({
      now,
      range: '24h',
      native: '100000000',
      tokens: [
        {
          denom: 't/tok',
          decimals: 6,
          balance: '1000000000',
          candles: [candle(0, '0.1'), candle(now - 3 * H, '0.4'), candle(now - H, '0.5')],
        },
      ],
      activity: [
        {
          ts: now - 2 * H,
          success: true,
          amounts: [
            { denom: 'udegen', amount: '400000000', dir: 'out' },
            { denom: 't/tok', amount: '1000000000', dir: 'in' },
          ],
        },
        {
          ts: now - 10 * H,
          success: true,
          amounts: [{ denom: 'udegen', amount: '500000000', dir: 'in' }],
        },
        // a failed tx moved nothing
        {
          ts: now - 5 * H,
          success: false,
          amounts: [{ denom: 'udegen', amount: '999000000', dir: 'out' }],
        },
      ],
      fees: [{ ts: now - 2 * H, fee: '10000' }],
    });
    expect(out).toHaveLength(24 * 4 + 1);
    const at = (t: number) => out.find((p) => p.t === t)?.value;
    expect(at(now)).toBe('600000000'); // 100 + 1 000 × 0.5
    expect(at(now - 90 * 60_000)).toBe('500000000'); // the token was at 0.4 then
    expect(at(now - 2 * H)).toBe('500000000'); // the buy at exactly t counts as done
    expect(at(now - 2 * H - 15 * 60_000)).toBe('500010000'); // before the buy and its fee
    expect(at(now - 11 * H)).toBe('10000'); // before the 500 DEGEN arrived
    expect(out[0]?.t).toBe(now - RANGE['24h'].spanMs);
  });

  it('sums wallets point by point', () => {
    const a = [
      { t: 1, value: '5' },
      { t: 2, value: '6' },
    ];
    const b = [
      { t: 1, value: '1' },
      { t: 2, value: '2' },
    ];
    expect(sumHistories([a, b])).toEqual([
      { t: 1, value: '6' },
      { t: 2, value: '8' },
    ]);
    expect(sumHistories([])).toEqual([]);
  });
});

describe('terminal settings', () => {
  it('fills and validates server or stored settings', () => {
    expect(normalizeTerminal(undefined)).toEqual(DEFAULT_TERMINAL);
    const s = normalizeTerminal({
      presets: { buy: ['1', '2', 'x', '4'], sell: ['10'] },
      slippageBps: 250,
      slippagePoolBps: 99_999,
      hotkeys: 'yes',
      sound: true,
      pulseFilters: { new: { preset: '5' } },
    });
    expect(s.presets).toEqual({ buy: ['1', '2', '100', '4'], sell: ['10'] });
    expect(s.slippageBps).toBe(250);
    expect(s.slippagePoolBps).toBe(300);
    expect(s.hotkeys).toBe(false);
    expect(s.sound).toBe(true);
    expect(s.pulseFilters).toEqual({ new: { preset: '5' } });
    expect(
      normalizeTerminal({ pulseFilters: { x: 'a'.repeat(PULSE_FILTERS_MAX_BYTES) } }).pulseFilters,
    ).toEqual({});
    expect(slippageFor(s, 'amm')).toBe(300);
    expect(slippageFor(s, 'curve')).toBe(250);
    expect(slippageFor(s, null)).toBe(250);
  });

  it('sanitizes local preferences', () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_PREFS);
    const p = sanitizePrefs({
      risk: { top10Pct: [20, 40], creatorPct: [50, 10] },
      chartMode: 'price',
      timeframe: '7m',
      presetIdx: 3,
      showTracked: false,
      levels: [{ bogus: true }],
    });
    expect(p.risk.top10Pct).toEqual([20, 40]);
    expect(p.risk.creatorPct).toEqual(DEFAULT_PREFS.risk.creatorPct);
    expect(p.chartMode).toBe('price');
    expect(p.timeframe).toBe('1m');
    expect(p.presetIdx).toBe(3);
    expect(p.showTracked).toBe(false);
    expect(p.levels).toEqual([]);
    expect(sanitizePrefs({ presetIdx: 4 }).presetIdx).toBe(0);
  });
});
