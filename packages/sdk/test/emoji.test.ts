import { describe, expect, it } from 'vitest';
import { BECH32 } from '@degen/config';
import { toBech32 } from '../src/address.ts';
import {
  EMOJI_ADDRESS_LENGTH,
  EMOJI_ALPHABET,
  fromEmojiAddress,
  isEmojiAddress,
  looksLikeEmojiAddress,
  parseAccountInput,
  shortEmojiAddress,
  toEmojiAddress,
} from '../src/emoji.ts';
import { AddressError, ValidationError } from '../src/errors.ts';
import { NameService, parseRecipient, type NameResolver } from '../src/names.ts';
import { generateEmojiVectors, type EmojiVectors } from '../scripts/gen-emoji-address.ts';
import { vector } from './helpers.ts';

const vectors = vector<EmojiVectors>('emoji-address.json');
const ALICE = vectors.valid[4]!;

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof AddressError ? e.code : 'OTHER';
  }
}

describe('emoji address vectors (packages/config/vectors/emoji-address.json)', () => {
  it('is up to date with the generator', () => {
    expect(generateEmojiVectors()).toEqual(vectors);
    expect(vectors.prefix).toBe(BECH32.accAddr);
  });

  it.each(vectors.valid.map((v) => [v.name, v] as const))('%s: both directions', (_n, v) => {
    expect(toEmojiAddress(v.address)).toBe(v.emoji);
    expect(fromEmojiAddress(v.emoji)).toBe(v.address);
    expect([...v.emoji]).toHaveLength(EMOJI_ADDRESS_LENGTH);
  });

  it.each(vectors.inputs.map((v) => [v.name, v] as const))('%s: accepted', (_n, v) => {
    expect(fromEmojiAddress(v.input)).toBe(v.address);
  });

  it.each(vectors.invalid.map((v) => [v.name, v] as const))('%s: refused', (_n, v) => {
    expect(code(() => fromEmojiAddress(v.input))).toBe(v.error);
  });
});

describe('emoji address alphabet', () => {
  it('has 256 distinct single code points with default emoji presentation', () => {
    expect(EMOJI_ALPHABET).toHaveLength(256);
    expect(new Set(EMOJI_ALPHABET).size).toBe(256);
    for (const e of EMOJI_ALPHABET) {
      expect([...e]).toHaveLength(1);
      expect(e).toMatch(/^\p{Emoji_Presentation}$/u);
      expect(e).not.toMatch(/\p{Emoji_Modifier_Base}/u);
    }
  });

  it('matches the alphabet in the vector file, in order', () => {
    expect([...EMOJI_ALPHABET]).toEqual(vectors.alphabet);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(EMOJI_ALPHABET)).toBe(true);
  });
});

describe('emoji address API', () => {
  it('round-trips random addresses', () => {
    for (let i = 0; i < 200; i++) {
      const data = crypto.getRandomValues(new Uint8Array(20));
      const address = toBech32(data);
      expect(fromEmojiAddress(toEmojiAddress(address))).toBe(address);
    }
  });

  it('accepts an upper-case bech32 address on the way in', () => {
    expect(toEmojiAddress(ALICE.address.toUpperCase())).toBe(ALICE.emoji);
  });

  it('refuses token addresses, valopers and other prefixes', () => {
    const ta = toBech32(new Uint8Array(32).fill(7));
    expect(code(() => toEmojiAddress(ta))).toBe('IS_TOKEN_ADDRESS');
    const valoper = toBech32(new Uint8Array(20).fill(7), BECH32.valAddr);
    expect(code(() => toEmojiAddress(valoper))).toBe('WRONG_PREFIX');
    expect(code(() => toEmojiAddress(toBech32(new Uint8Array(20), 'cosmos')))).toBe('WRONG_PREFIX');
  });

  it('detects a typo in every position', () => {
    const list = [...ALICE.emoji];
    for (let i = 0; i < list.length; i++) {
      const l = [...list];
      l[i] = EMOJI_ALPHABET[(EMOJI_ALPHABET.indexOf(l[i]!) + 37) % 256]!;
      expect(isEmojiAddress(l.join(''))).toBe(false);
    }
  });

  it('tells emoji input from text input', () => {
    expect(looksLikeEmojiAddress(ALICE.emoji)).toBe(true);
    expect(looksLikeEmojiAddress(`${ALICE.emoji.slice(0, 2)} oops`)).toBe(true);
    expect(looksLikeEmojiAddress(ALICE.address)).toBe(false);
    expect(looksLikeEmojiAddress('anon.degen')).toBe(false);
  });

  it('parseAccountInput takes either form and refuses TAs', () => {
    expect(parseAccountInput(ALICE.emoji)).toBe(ALICE.address);
    expect(parseAccountInput(` ${ALICE.address.toUpperCase()} `)).toBe(ALICE.address);
    expect(code(() => parseAccountInput(toBech32(new Uint8Array(32))))).toBe('IS_TOKEN_ADDRESS');
    expect(code(() => parseAccountInput('nope'))).toBe('NOT_BECH32');
  });

  it('shortens to the first and last four', () => {
    const list = [...ALICE.emoji];
    expect(shortEmojiAddress(ALICE.emoji)).toBe(
      `${list.slice(0, 4).join('')}…${list.slice(-4).join('')}`,
    );
    expect(shortEmojiAddress('🐵🐶')).toBe('🐵🐶');
  });
});

describe('parseRecipient with emoji addresses', () => {
  const resolver: NameResolver = {
    resolve: () => Promise.resolve(null),
    reverse: () => Promise.resolve(null),
  };
  const names = new NameService(resolver);

  it('resolves an emoji address to its maw1 address', async () => {
    await expect(parseRecipient(ALICE.emoji, names)).resolves.toEqual({
      kind: 'emoji',
      input: ALICE.emoji,
      address: ALICE.address,
    });
  });

  it('reports a typo as an address error, not a name error', async () => {
    const bad = vectors.invalid.find((c) => c.error === 'BAD_CHECKSUM')!.input;
    await expect(parseRecipient(bad, names)).rejects.toBeInstanceOf(AddressError);
    await expect(parseRecipient(bad, names)).rejects.not.toBeInstanceOf(ValidationError);
  });
});
