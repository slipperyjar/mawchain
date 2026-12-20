import { describe, expect, it } from 'vitest';
import { isValidName } from '@degen/sdk/core';
import { checkName, editDistance, lookalikeOf, skeleton, stripName } from '../src/lib/rules';
import { VERIFIED_NAMES } from '../src/lib/verified';

const ok = (input: string) => Object.fromEntries(checkName(input).rules.map((r) => [r.id, r.ok]));

describe('stripName', () => {
  it('trims, lower-cases and drops the TLD', () => {
    expect(stripName('  Anon.DEGEN ')).toBe('anon');
    expect(stripName('anon')).toBe('anon');
    expect(stripName('')).toBe('');
  });
});

describe('checkName', () => {
  it('accepts names the chain accepts', () => {
    for (const n of ['abc', 'anon', 'a1-b2', 'x'.repeat(20), 'ab-c']) {
      expect(checkName(n).valid).toBe(true);
      expect(checkName(n).rules.every((r) => r.ok)).toBe(true);
    }
  });

  it('explains each refused rule', () => {
    expect(ok('ab')).toMatchObject({ length: false, charset: true, edges: true });
    expect(ok('x'.repeat(21))).toMatchObject({ length: false });
    expect(ok('an_on')).toMatchObject({ charset: false });
    expect(ok('-anon')).toMatchObject({ edges: false });
    expect(ok('anon-')).toMatchObject({ edges: false });
    expect(ok('xn--abc')).toMatchObject({ idna: false, charset: true });
    expect(checkName('xn--abc').valid).toBe(false);
  });

  it('refuses Unicode and flags it', () => {
    const c = checkName('dégen');
    expect(c.valid).toBe(false);
    expect(c.unicode).toBe(true);
    expect(ok('dégen').charset).toBe(false);
    expect(checkName('degen').unicode).toBe(false);
  });

  it('never disagrees with the SDK verdict when every rule passes', () => {
    const samples = [
      'abc',
      'a--b',
      'ab--c',
      'a-b-c',
      '0x0',
      '9lives',
      'aa',
      'A',
      '---',
      'abc.',
      'ab c',
    ];
    for (const s of samples) {
      const c = checkName(s);
      expect(c.valid).toBe(isValidName(c.name));
      if (c.rules.every((r) => r.ok)) expect(c.valid).toBe(true);
      if (!c.valid) expect(c.rules.some((r) => !r.ok)).toBe(true);
    }
  });
});

describe('skeleton and edit distance', () => {
  it('maps confusable characters to one shape', () => {
    expect(skeleton('deqen')).toBe(skeleton('degen'));
    expect(skeleton('d3gen')).toBe(skeleton('degen'));
    expect(skeleton('de-gen')).toBe(skeleton('degen'));
    expect(skeleton('rnint')).toBe(skeleton('mint'));
    expect(skeleton('vvallet')).toBe(skeleton('wallet'));
    expect(skeleton('anon')).not.toBe(skeleton('degen'));
  });

  it('counts edits with transpositions and caps at max + 1', () => {
    expect(editDistance('degen', 'degen')).toBe(0);
    expect(editDistance('degen', 'degne')).toBe(1);
    expect(editDistance('degen', 'degenn')).toBe(1);
    expect(editDistance('degen', 'dgn')).toBe(2);
    expect(editDistance('degen', 'anonymous', 2)).toBe(3);
  });
});

describe('lookalikeOf', () => {
  const verified = ['degen', 'swap', 'wallet'];

  it('flags imitations of verified names', () => {
    expect(lookalikeOf('deqen', verified)).toBe('degen');
    expect(lookalikeOf('degne', verified)).toBe('degen');
    expect(lookalikeOf('vvallet', verified)).toBe('wallet');
    expect(lookalikeOf('svvap', verified)).toBe('swap');
  });

  it('leaves verified names and unrelated names alone', () => {
    expect(lookalikeOf('degen', verified)).toBeNull();
    expect(lookalikeOf('anon', verified)).toBeNull();
    // short verified names only match by skeleton, not by one edit
    expect(lookalikeOf('swan', verified)).toBeNull();
  });

  it('ships a verified list of chain-valid names without duplicates', () => {
    expect(VERIFIED_NAMES.length).toBeGreaterThan(10);
    expect(new Set(VERIFIED_NAMES).size).toBe(VERIFIED_NAMES.length);
    for (const n of VERIFIED_NAMES) expect(isValidName(n)).toBe(true);
  });
});
