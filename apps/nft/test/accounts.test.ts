// @vitest-environment node
import { toEmojiAddress } from '@degen/sdk';
import { describe, expect, it } from 'vitest';
import { accountOf, emojiOf, emojiRouteTarget, parseAccountList } from '../src/lib/accounts';

const ALICE = 'maw1cz5y326xrw6d4r4vuyduf47ujvccv92x5ge9ks';
const BOB = 'maw1n9anqmzv0pmr2csv3gjwdajcmtsunupmjcvywd';

describe('emoji addresses on the Market (02 §8.1)', () => {
  it('maps an emoji route param to the canonical maw1 and leaves other params alone', () => {
    const emoji = toEmojiAddress(ALICE);
    expect(emojiRouteTarget(emoji)).toBe(ALICE);
    expect(emojiRouteTarget(ALICE)).toBeNull();
    // a typo breaks the checksum: not a redirect
    const broken = [...emoji].reverse().join('');
    expect(emojiRouteTarget(broken)).toBeNull();
  });

  it('shows the emoji form of an account and nothing for anything else', () => {
    expect(emojiOf(ALICE)).toBe(toEmojiAddress(ALICE));
    expect(emojiOf('maw1notanaddress')).toBeNull();
  });

  it('reads maw1 in any case and emoji, refusing other prefixes', () => {
    expect(accountOf(ALICE.toUpperCase())).toBe(ALICE);
    expect(accountOf(`  ${toEmojiAddress(BOB)} `)).toBe(BOB);
    expect(accountOf('cosmos1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq')).toBeNull();
    expect(accountOf('')).toBeNull();
  });

  it('parses a recipient list: lines, commas, spaces, emoji with gaps, duplicates and junk', () => {
    const emoji = [...toEmojiAddress(BOB)];
    const spaced = `${emoji.slice(0, 8).join('')} ${emoji.slice(8, 16).join('')} ${emoji.slice(16).join('')}`;
    const text = [`${ALICE} ${ALICE.toUpperCase()}`, spaced, `junk; ${BOB}`, ''].join('\n');
    const r = parseAccountList(text);
    expect(r.accounts).toEqual([ALICE, BOB]);
    expect(r.duplicates).toBe(2);
    expect(r.bad).toEqual(['junk']);
  });
});
