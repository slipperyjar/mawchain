import { describe, expect, it } from 'vitest';
import {
  EMPTY_FILTERS,
  FILTER_PARAM_KEYS,
  activeFilterCount,
  applyFilters,
  cleanBound,
  filtersFromParams,
  filtersToParams,
  type Filters,
} from '../src/lib/filters';
import { sortFromParam, sortRows, sortToParam } from '../src/lib/sort';
import { deletePreset, loadPresets, presetFilters, savePreset } from '../src/lib/presets';
import { token } from './fixtures';

const f = (over: Partial<Filters>): Filters => ({ ...structuredClone(EMPTY_FILTERS), ...over });

describe('filters ↔ URL', () => {
  it('serializes only set values with stable short keys and reads them back', () => {
    const filters = f({
      liquidity: { min: '100', max: null },
      mcap: { min: null, max: '50000.50' },
      age: { min: '5', max: '1440' },
      status: 'curve',
      socials: true,
      maxCreatorPct: '10',
    });
    const params = filtersToParams(filters);
    expect(params).toEqual({
      minLiq: '100',
      maxMcap: '50000.5',
      minAge: '5',
      maxAge: '1440',
      status: 'curve',
      socials: '1',
      maxCreator: '10',
    });
    expect(filtersToParams(filtersFromParams(params))).toEqual(params);
    expect(Object.keys(params).every((k) => FILTER_PARAM_KEYS.includes(k))).toBe(true);
  });

  it('accepts numbers from the router and drops junk instead of throwing', () => {
    const back = filtersFromParams({
      minLiq: 100,
      maxLiq: 'lots',
      minTxns: '1.5',
      status: 'moon',
      maxCreator: '250',
    });
    expect(back.liquidity).toEqual({ min: '100', max: null });
    expect(back.txns).toEqual({ min: null, max: null });
    expect(back.status).toBe('all');
    expect(back.maxCreatorPct).toBeNull();
    expect(activeFilterCount(back)).toBe(1);
  });

  it('normalizes bounds and swaps an inverted range', () => {
    expect(cleanBound(' 1,000.50 ', 'dec')).toBe('1000.5');
    expect(cleanBound('007', 'int')).toBe('7');
    expect(cleanBound('12.', 'dec')).toBe('12');
    expect(cleanBound('-1', 'dec')).toBeNull();
    expect(filtersToParams(f({ volume: { min: '9', max: '2' } }))).toEqual({
      minVol: '2',
      maxVol: '9',
    });
  });

  it('applies ranges on the chosen window, status, socials and creator cap', () => {
    const now = 60 * 60_000;
    const rows = [
      token(1, { status: 'curve', socials: { x: 'https://x.com/a' } }, { liquidityQuote: '500' }),
      token(2, { status: 'graduated' }, { liquidityQuote: '50' }),
      token(
        3,
        { status: 'amm' },
        {
          liquidityQuote: '900',
          risk: { ...token(3).stats.risk, creatorPct: '40' },
        },
      ),
    ];
    expect(
      applyFilters(rows, f({ liquidity: { min: '100', max: null } }), 'h1', now).map(
        (t) => t.symbol,
      ),
    ).toEqual(['TKN1', 'TKN3']);
    expect(applyFilters(rows, f({ status: 'pool' }), 'h1', now).map((t) => t.symbol)).toEqual([
      'TKN2',
      'TKN3',
    ]);
    expect(applyFilters(rows, f({ socials: true }), 'h1', now)).toHaveLength(1);
    expect(applyFilters(rows, f({ maxCreatorPct: '10' }), 'h1', now)).toHaveLength(2);
    expect(applyFilters(rows, f({ age: { min: '61', max: null } }), 'h1', now)).toHaveLength(0);
  });
});

describe('sort ↔ URL', () => {
  it('round-trips column:dir and rejects unknown columns', () => {
    expect(sortToParam({ id: 'volume', dir: 'desc' })).toBe('volume:desc');
    expect(sortFromParam('volume:desc')).toEqual({ id: 'volume', dir: 'desc' });
    expect(sortFromParam('mcap:asc')).toEqual({ id: 'mcap', dir: 'asc' });
    expect(sortFromParam('hack:desc')).toBeNull();
    expect(sortFromParam(42)).toBeNull();
    expect(sortToParam(null)).toBeUndefined();
  });

  it('sorts Dec strings exactly (no float rounding) and keeps ties stable', () => {
    const a = token(1, {}, { mcapQuote: '0.000000000000000002' });
    const b = token(2, {}, { mcapQuote: '0.000000000000000001' });
    const c = token(3, {}, { mcapQuote: '0.000000000000000002' });
    const rank = (t: { symbol: string }) => Number(t.symbol.slice(3));
    expect(
      sortRows([a, b, c], { id: 'mcap', dir: 'asc' }, 'h1', rank).map((t) => t.symbol),
    ).toEqual(['TKN2', 'TKN1', 'TKN3']);
    expect(
      sortRows([a, b, c], { id: 'mcap', dir: 'desc' }, 'h1', rank).map((t) => t.symbol),
    ).toEqual(['TKN1', 'TKN3', 'TKN2']);
  });
});

describe('presets', () => {
  it('stores a preset as URL params, replaces by name and survives reloads', () => {
    let list = savePreset([], 'Fresh', f({ age: { min: null, max: '60' } }));
    list = savePreset(list, 'fresh', f({ age: { min: null, max: '30' } }));
    expect(list).toHaveLength(1);
    expect(loadPresets()[0]?.params).toEqual({ maxAge: '30' });
    expect(presetFilters(loadPresets()[0]!).age.max).toBe('30');
    expect(deletePreset(list, 'fresh')).toEqual([]);
  });
});
