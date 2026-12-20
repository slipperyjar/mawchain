import { describe, expect, it } from 'vitest';
import { isFramed } from '../src/lib/frame';

describe('frame guard (P19 finding 001)', () => {
  it('lets a top-level page render', () => {
    const w = { self: null as unknown, top: null as unknown };
    w.self = w;
    w.top = w;
    expect(isFramed(w)).toBe(false);
  });

  it('refuses inside a frame', () => {
    expect(isFramed({ self: {}, top: {} })).toBe(true);
  });

  it('refuses when the parent cannot be read', () => {
    const w = {
      self: {},
      get top(): unknown {
        throw new Error('SecurityError');
      },
    };
    expect(isFramed(w)).toBe(true);
  });
});
