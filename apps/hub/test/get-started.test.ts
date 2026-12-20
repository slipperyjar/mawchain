import { describe, expect, it } from 'vitest';
import { deriveSteps, type StepInput } from '../src/data/get-started.ts';

const base: StepInput = {
  walletDetected: false,
  address: null,
  nativeBalance: null,
  hasCoinActivity: null,
  hasName: null,
};
const states = (i: Partial<StepInput>) => deriveSteps({ ...base, ...i }).map((s) => s.state);

describe('deriveSteps', () => {
  it('a fresh visitor starts at "install wallet"', () => {
    expect(states({})).toEqual(['current', 'todo', 'todo', 'todo']);
  });

  it('a detected wallet completes step 1 even before connecting', () => {
    expect(states({ walletDetected: true })).toEqual(['done', 'current', 'todo', 'todo']);
  });

  it('shows "checking" while indexer data loads for a connected address', () => {
    expect(states({ address: 'maw1x' })).toEqual(['done', 'checking', 'checking', 'checking']);
  });

  it('walks the steps as balance, coin activity and a name appear', () => {
    const addr = { address: 'maw1x' };
    expect(states({ ...addr, nativeBalance: '0', hasCoinActivity: false, hasName: false })).toEqual(
      ['done', 'current', 'todo', 'todo'],
    );
    expect(states({ ...addr, nativeBalance: '1', hasCoinActivity: false, hasName: false })).toEqual(
      ['done', 'done', 'current', 'todo'],
    );
    expect(states({ ...addr, nativeBalance: '1', hasCoinActivity: true, hasName: false })).toEqual([
      'done',
      'done',
      'done',
      'current',
    ]);
    expect(states({ ...addr, nativeBalance: '1', hasCoinActivity: true, hasName: true })).toEqual([
      'done',
      'done',
      'done',
      'done',
    ]);
  });

  it('a later step can be done before an earlier one (name bought with gifted DEGEN spent)', () => {
    expect(
      states({ address: 'maw1x', nativeBalance: '0', hasCoinActivity: true, hasName: true }),
    ).toEqual(['done', 'current', 'done', 'done']);
  });

  it('treats a malformed balance as not funded (no float parsing)', () => {
    expect(
      states({
        address: 'maw1x',
        nativeBalance: '1.5',
        hasCoinActivity: false,
        hasName: false,
      })[1],
    ).toBe('current');
  });
});
