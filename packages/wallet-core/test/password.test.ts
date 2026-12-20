import { describe, expect, it } from 'vitest';
import { passwordStrength } from '../src/password.ts';

describe('password strength', () => {
  it.each([
    ['short', 0, false],
    ['password', 1, false],
    ['12345678', 1, false],
    ['aaaaaaaaaaaa', 1, false],
    ['trenchcoat', 2, true],
    ['Trench77x', 3, true],
    ['olive bone chemlight stencil 2026', 4, true],
  ] as const)('%s → score %i', (pw, score, ok) => {
    const s = passwordStrength(pw);
    expect(s.score).toBe(score);
    expect(s.acceptable).toBe(ok);
  });

  it('gives a hint unless strong', () => {
    expect(passwordStrength('short').hint).toMatch(/8 characters/);
    expect(passwordStrength('password').hint).toMatch(/common/);
    expect(passwordStrength('olive bone chemlight stencil 2026').hint).toBe('');
  });
});
