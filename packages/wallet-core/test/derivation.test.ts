import { describe, expect, it } from 'vitest';
import { COIN_TYPE } from '@degen/config';
import { deriveAccount, parseMnemonic, parsePrivateKey, newId } from '../src/keyring.ts';
import {
  createMnemonic,
  isValidMnemonic,
  pickVerifyPositions,
  checkVerifyWords,
  unknownWords,
} from '../src/mnemonic.ts';
import fixture from './fixtures/degend-keys.json' with { type: 'json' };

describe('derivation matches degend keys (P08 §7)', () => {
  it('fixture was generated for the current COIN_TYPE', () => {
    expect(fixture.coinType).toBe(COIN_TYPE);
    expect(fixture.cases.length).toBeGreaterThanOrEqual(20);
  });

  it.each(fixture.cases.map((c) => [c.name, c.index, c] as const))('%s #%i', (_n, _i, c) => {
    const secret = { id: newId(), kind: 'mnemonic' as const, mnemonic: c.mnemonic, createdAt: 0 };
    expect(deriveAccount(secret, c.index).address).toBe(c.address);
  });
});

describe('mnemonics and keys', () => {
  it('generates valid 12 and 24 word phrases', () => {
    expect(createMnemonic(12).split(' ')).toHaveLength(12);
    expect(createMnemonic(24).split(' ')).toHaveLength(24);
    expect(isValidMnemonic(createMnemonic(12))).toBe(true);
    expect(createMnemonic()).not.toBe(createMnemonic());
  });

  it('normalizes and validates imports', () => {
    const m = fixture.cases[0]!.mnemonic;
    expect(parseMnemonic(`  ${m.toUpperCase().replace(/ /g, '   ')}\n`)).toBe(m);
    expect(() => parseMnemonic('abandon abandon')).toThrow(/12 or 24/);
    expect(unknownWords('abandon zzzz about')).toEqual(['zzzz']);
  });

  it('picks 3 distinct positions and checks the answers', () => {
    const pos = pickVerifyPositions(12);
    expect(new Set(pos).size).toBe(3);
    expect(pos.every((p) => p >= 0 && p < 12)).toBe(true);
    const m = fixture.cases[0]!.mnemonic;
    const words = m.split(' ');
    expect(
      checkVerifyWords(m, Object.fromEntries(pos.map((p) => [p, ` ${words[p]!.toUpperCase()} `]))),
    ).toBe(true);
    expect(checkVerifyWords(m, Object.fromEntries(pos.map((p) => [p, 'zoo'])))).toBe(false);
  });

  it('accepts a 64-hex private key and refuses anything else', () => {
    const hex = '0x' + '1'.repeat(64);
    const parsed = parsePrivateKey(hex);
    expect(parsed).toBe('1'.repeat(64));
    const acc = deriveAccount(
      { id: 'k', kind: 'privateKey', privateKeyHex: parsed, createdAt: 0 },
      0,
    );
    expect(acc.address).toMatch(/^maw1[0-9a-z]{38}$/);
    expect(() => parsePrivateKey('abc')).toThrow(/64 hex/);
    expect(() => parsePrivateKey('0'.repeat(64))).toThrow();
  });
});
