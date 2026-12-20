import type { MintPhase } from '@degen/types';
import { describe, expect, it } from 'vitest';
import {
  activePhaseIndex,
  dropState,
  formatCountdown,
  fromLocalInput,
  maxMintable,
  nextChangeAt,
  phaseStatus,
  toLocalInput,
  validatePhases,
  type PhaseDraft,
  mintOpening,
} from '../src/lib/phases';

const ph = (index: number, start: number, end: number | null): MintPhase => ({
  index,
  name: `P${index}`,
  start,
  end,
  price: '0',
  perWalletLimit: 0,
  allowlist: false,
  minted: 0,
});

describe('phases on the chain clock', () => {
  const phases = [ph(0, 100, 200), ph(1, 200, null)];

  it('start is inclusive, end exclusive (01 §10)', () => {
    expect(phaseStatus(phases[0] as MintPhase, 99)).toBe('upcoming');
    expect(phaseStatus(phases[0] as MintPhase, 100)).toBe('live');
    expect(phaseStatus(phases[0] as MintPhase, 200)).toBe('ended');
    expect(activePhaseIndex(phases, 199)).toBe(0);
    expect(activePhaseIndex(phases, 200)).toBe(1);
    expect(activePhaseIndex(phases, 1e12)).toBe(1);
    expect(activePhaseIndex(phases, 50)).toBeNull();
  });

  it('drop state and the next timer target', () => {
    expect(dropState({ phases, minted: 0, maxSupply: 10 }, 50)).toBe('upcoming');
    expect(dropState({ phases, minted: 0, maxSupply: 10 }, 150)).toBe('live');
    expect(dropState({ phases, minted: 10, maxSupply: 10 }, 150)).toBe('sold-out');
    expect(dropState({ phases: [ph(0, 1, 2)], minted: 0, maxSupply: 10 }, 5)).toBe('ended');
    expect(nextChangeAt(phases, 50)).toBe(100);
    expect(nextChangeAt(phases, 150)).toBe(200);
    expect(nextChangeAt(phases, 250)).toBeNull();
  });

  it('mintable now: per-tx cap, wallet limit, supply', () => {
    expect(maxMintable({ perWalletLimit: 0, mintedByMe: 0, remainingSupply: 100 })).toBe(10);
    expect(maxMintable({ perWalletLimit: 3, mintedByMe: 1, remainingSupply: 100 })).toBe(2);
    expect(maxMintable({ perWalletLimit: 3, mintedByMe: 5, remainingSupply: 100 })).toBe(0);
    expect(maxMintable({ perWalletLimit: 0, mintedByMe: 0, remainingSupply: 4 })).toBe(4);
  });

  it('countdown format', () => {
    expect(formatCountdown(-5)).toBe('00:00:00');
    expect(formatCountdown(61_000)).toBe('00:01:01');
    expect(formatCountdown(2 * 86_400_000 + 4 * 3_600_000 + 11 * 60_000 + 9_000)).toBe(
      '2d 04:11:09',
    );
  });

  it('datetime-local round trip', () => {
    const t = new Date(2027, 0, 2, 3, 4).getTime();
    expect(fromLocalInput(toLocalInput(t))).toBe(t);
    expect(Number.isNaN(fromLocalInput('tomorrow'))).toBe(true);
  });
});

describe('mint button at a phase start', () => {
  it('waits for a block inside the phase, never for a stale status', () => {
    const start = 1_000_000;
    // the clock says live, the latest block is still before the start: hold
    expect(mintOpening(start, start - 800, start + 200)).toBe(true);
    // a block inside the phase: go
    expect(mintOpening(start, start, start + 200)).toBe(false);
    // no block time yet, or a status older than the grace period: do not hold
    expect(mintOpening(start, null, start + 200)).toBe(false);
    expect(mintOpening(start, start - 800, start - 800 + 15_000)).toBe(false);
  });
});

describe('phase drafts against the chain rules', () => {
  const ok = (p: string) => /^\d+(\.\d+)?$/.test(p);
  const d = (patch: Partial<PhaseDraft>): PhaseDraft => ({
    name: 'Public',
    start: 2000,
    end: null,
    price: '1',
    perWalletLimit: 0,
    allowlist: [],
    ...patch,
  });

  it('accepts sorted, non-overlapping phases with an open last one', () => {
    expect(validatePhases([d({ name: 'AL', end: 3000 }), d({ start: 3000 })], 1000, ok)).toEqual(
      [],
    );
  });

  it('reports every broken rule with its phase', () => {
    const issues = validatePhases(
      [
        d({ name: '', start: 500, end: null }),
        d({ start: 400, end: 300, price: 'x', perWalletLimit: -1 }),
      ],
      1000,
      ok,
    );
    expect(issues.map((i) => `${i.index}:${i.message}`)).toEqual([
      '0:Name must be 1–32 characters',
      '0:The first phase must start in the future',
      '0:Only the last phase can be open-ended',
      '1:End must be after start',
      '1:Enter a price (0 for a free mint)',
      '1:Wallet limit must be 0 or more',
    ]);
    expect(validatePhases([], 0, ok)).toEqual([{ index: -1, message: 'Add at least one phase' }]);
    expect(validatePhases([d({ end: 3000 }), d({ start: 2500 })], 1000, ok)).toEqual([
      { index: 1, message: 'Starts before the previous phase ends' },
    ]);
  });
});
