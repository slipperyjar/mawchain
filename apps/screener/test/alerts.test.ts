import { describe, expect, it } from 'vitest';
import {
  MAX_ALERTS,
  createAlert,
  crosses,
  directionFor,
  evaluateAlerts,
  loadAlerts,
  saveAlerts,
  type PriceAlert,
} from '../src/lib/alerts';
import { alertSummary, alertText, useAlerts, watchedTokens } from '../src/data/alerts';
import { STORAGE_PREFIX } from '../src/lib/storage';
import { taOf } from './fixtures';

const TA = taOf(1);

describe('price alerts', () => {
  it('derives the direction from where the level sits', () => {
    expect(directionFor('0.01', '0.02')).toBe('above');
    expect(directionFor('0.01', '0.005')).toBe('below');
  });

  it('fires once when the value crosses the level, comparing Dec strings', () => {
    const up = { direction: 'above' as const, level: '0.000000000000000002' };
    expect(crosses('0.000000000000000001', '0.000000000000000002', up)).toBe(true);
    expect(crosses('0.000000000000000002', '0.000000000000000003', up)).toBe(false);
    const down = { direction: 'below' as const, level: '100' };
    expect(crosses('101', '99.99', down)).toBe(true);
    expect(crosses('99', '98', down)).toBe(false);
  });

  it('evaluates per token, needs a previous observation and marks fired alerts', () => {
    const a = createAlert(
      { ta: TA, symbol: 'MUD', metric: 'mcap', level: '20000', current: '12500' },
      1,
    );
    const other = createAlert(
      { ta: taOf(2), symbol: 'X', metric: 'price', level: '1', current: '0.5' },
      1,
    );
    expect(a.direction).toBe('above');
    const next = { price: '0.03', mcap: '30000' };
    expect(evaluateAlerts([a], TA, null, next, 5).fired).toHaveLength(0);
    const r = evaluateAlerts([a, other], TA, { price: '0.01', mcap: '12500' }, next, 5);
    expect(r.fired.map((x) => x.id)).toEqual([a.id]);
    expect(r.list[0]?.firedAt).toBe(5);
    expect(r.list[1]).toBe(other);
    expect(
      evaluateAlerts(r.list, TA, next, { price: '0.04', mcap: '40000' }, 6).fired,
    ).toHaveLength(0);
  });

  it('rejects malformed levels and corrupted storage', () => {
    expect(() =>
      createAlert({ ta: TA, symbol: 'MUD', metric: 'price', level: '1e-9', current: '1' }, 1),
    ).toThrow();
    localStorage.setItem(`${STORAGE_PREFIX}alerts`, JSON.stringify([{ id: 1 }]));
    expect(loadAlerts()).toEqual([]);
    const ok = createAlert(
      { ta: TA, symbol: 'MUD', metric: 'price', level: '0.5', current: '1' },
      1,
    );
    saveAlerts(Array.from({ length: MAX_ALERTS + 5 }, (_, i) => ({ ...ok, id: String(i) })));
    expect(loadAlerts()).toHaveLength(MAX_ALERTS);
  });

  it('store: add, re-arm with a fresh direction, remove; watcher list skips fired', () => {
    useAlerts.setState({ list: [] });
    const a = createAlert(
      { ta: TA, symbol: 'MUD', metric: 'price', level: '0.02', current: '0.01' },
      1,
    );
    expect(useAlerts.getState().add(a)).toBe(true);
    expect(watchedTokens(useAlerts.getState().list)).toEqual([TA]);
    const fired: PriceAlert = { ...a, firedAt: 9 };
    useAlerts.getState().replace([fired]);
    expect(watchedTokens(useAlerts.getState().list)).toEqual([]);
    useAlerts.getState().rearm(a.id, { price: '0.05', mcap: '1' });
    const re = useAlerts.getState().list[0];
    expect(re?.firedAt).toBeNull();
    expect(re?.direction).toBe('below');
    useAlerts.getState().remove(a.id);
    expect(useAlerts.getState().list).toEqual([]);
  });

  it('writes plain-text messages', () => {
    const a = createAlert(
      { ta: TA, symbol: 'MUD', metric: 'price', level: '0.00000004521', current: '0.00000001' },
      1,
    );
    expect(alertText(a)).toBe('MUD price rose to 0.0₇4521 DEGEN');
    expect(alertSummary(a)).toBe('MUD price at or above 0.0₇4521 DEGEN');
  });
});
