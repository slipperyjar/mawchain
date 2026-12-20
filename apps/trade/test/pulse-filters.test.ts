import { describe, expect, it } from 'vitest';
import {
  activeFilterCount,
  columnsFromSettings,
  columnsToSettings,
  compareInColumn,
  matchesFilter,
  parseKeywords,
  sanitizeFilters,
  sanitizePreset,
  serverFilters,
} from '../src/lib/pulse-filters';
import { curveState, stats, token } from './fixtures';

const NOW = 60 * 60_000; // one hour after the epoch: fixture tokens are created at 0

describe('pulse filters', () => {
  it('parses keywords: lowercase, no blanks or duplicates, capped', () => {
    expect(parseKeywords(' Pepe, RAT  pepe,,dog ')).toEqual(['pepe', 'rat', 'dog']);
    expect(parseKeywords(Array.from({ length: 20 }, (_, i) => `k${i}`).join(' '))).toHaveLength(10);
    expect(parseKeywords('x'.repeat(40))[0]).toHaveLength(24);
  });

  it('sanitizes untrusted settings JSON', () => {
    expect(sanitizeFilters(null)).toEqual({});
    expect(
      sanitizeFilters({
        minAgeMin: 5,
        maxAgeMin: -1,
        minMcap: '1000',
        maxMcap: '1e9',
        minHolders: 1.5,
        maxSnipers: 3,
        hasSocials: 'yes',
        imageOnly: true,
        include: ['Rat', 7, ''],
        exclude: 'scam',
        evil: '<script>',
      }),
    ).toEqual({ minAgeMin: 5, minMcap: '1000', maxSnipers: 3, imageOnly: true, include: ['rat'] });
  });

  it('keeps only valid positive presets', () => {
    expect(sanitizePreset('25')).toBe('25');
    expect(sanitizePreset('0.5')).toBe('0.5');
    expect(sanitizePreset('0')).toBe('10');
    expect(sanitizePreset('-5')).toBe('10');
    expect(sanitizePreset(12, '50')).toBe('50');
  });

  it('round-trips per-column configs and fills defaults', () => {
    const cols = columnsFromSettings(
      { new: { filters: { minHolders: 10 }, preset: '25' }, migrated: 'bad' },
      '5',
    );
    expect(cols.new).toEqual({ filters: { minHolders: 10 }, preset: '25' });
    expect(cols.stretch).toEqual({ filters: {}, preset: '5' });
    expect(cols.migrated).toEqual({ filters: {}, preset: '5' });
    expect(columnsFromSettings(columnsToSettings(cols))).toEqual({
      ...cols,
      stretch: { filters: {}, preset: '5' },
      migrated: { filters: {}, preset: '5' },
    });
  });

  it('sends the API subset only', () => {
    expect(
      serverFilters({
        minMcap: '1',
        maxMcap: '9',
        minHolders: 0,
        maxCreatorPct: '5',
        hasSocials: false,
        minAgeMin: 3,
        include: ['x'],
      }),
    ).toEqual({ minMcap: '1', maxMcap: '9', minHolders: 0, maxCreatorPct: '5', hasSocials: false });
    expect(activeFilterCount({ minMcap: '1', include: [], hasSocials: false })).toBe(2);
  });

  it('matches age, mcap, volume, holders and risk bounds', () => {
    const t = token({
      stats: stats({
        mcapQuote: '50000',
        holders: 40,
        volumeQuote: { m5: '0', h1: '0', h6: '0', h24: '1200.5' },
        risk: {
          creatorPct: '4.5',
          top10Pct: '31',
          snipers: 2,
          snipersPct: '3',
          bundlePct: null,
          insidersPct: null,
          creatorSold: false,
        },
      }),
    });
    expect(matchesFilter(t, {}, NOW)).toBe(true);
    expect(matchesFilter(t, { minAgeMin: 61 }, NOW)).toBe(false);
    expect(matchesFilter(t, { maxAgeMin: 59 }, NOW)).toBe(false);
    expect(matchesFilter(t, { minAgeMin: 60, maxAgeMin: 60 }, NOW)).toBe(true);
    expect(matchesFilter(t, { minMcap: '50000', maxMcap: '50000.0' }, NOW)).toBe(true);
    expect(matchesFilter(t, { minMcap: '50000.000001' }, NOW)).toBe(false);
    expect(matchesFilter(t, { maxMcap: '49999.99' }, NOW)).toBe(false);
    expect(matchesFilter(t, { minVolume: '1200.6' }, NOW)).toBe(false);
    expect(matchesFilter(t, { maxVolume: '1200.5' }, NOW)).toBe(true);
    expect(matchesFilter(t, { minHolders: 41 }, NOW)).toBe(false);
    expect(matchesFilter(t, { maxTop10Pct: '30.99' }, NOW)).toBe(false);
    expect(matchesFilter(t, { maxCreatorPct: '4.5' }, NOW)).toBe(true);
    expect(matchesFilter(t, { maxSnipers: 1 }, NOW)).toBe(false);
  });

  it('matches socials, image and keywords', () => {
    const plain = token({ symbol: 'RAT', name: 'Trench Rat' });
    const social = token({ socials: { telegram: 'https://t.me/x' }, image: 'https://img/x.png' });
    expect(matchesFilter(plain, { hasSocials: true }, NOW)).toBe(false);
    expect(matchesFilter(social, { hasSocials: true }, NOW)).toBe(true);
    expect(matchesFilter(social, { hasSocials: false }, NOW)).toBe(false);
    expect(matchesFilter(plain, { imageOnly: true }, NOW)).toBe(false);
    expect(matchesFilter(social, { imageOnly: true }, NOW)).toBe(true);
    expect(matchesFilter(plain, { include: ['trench'] }, NOW)).toBe(true);
    expect(matchesFilter(plain, { include: ['dog', 'cat'] }, NOW)).toBe(false);
    expect(matchesFilter(plain, { exclude: ['rat'] }, NOW)).toBe(false);
  });

  it('orders columns by age, progress and graduation time', () => {
    const a = token({
      createdAt: 1,
      stats: stats({ curve: curveState({ progressBps: 9000, graduatedAt: 50 }) }),
    });
    const b = token({
      createdAt: 2,
      stats: stats({ curve: curveState({ progressBps: 9500, graduatedAt: 40 }) }),
    });
    expect([a, b].sort((x, y) => compareInColumn('new', x, y))[0]).toBe(b);
    expect([a, b].sort((x, y) => compareInColumn('stretch', x, y))[0]).toBe(b);
    expect([a, b].sort((x, y) => compareInColumn('migrated', x, y))[0]).toBe(a);
  });
});
