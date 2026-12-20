/**
 * Generates packages/config/vectors/emoji-address.json (02 §8.1, §9): the emoji address alphabet,
 * valid cases (address ↔ emoji, plus inputs with spaces and variation selectors) and invalid
 * inputs with the error each must raise. Checked by the SDK test (test/emoji.test.ts); any other
 * implementation of the format must pass the same file.
 *
 * Output is deterministic, so re-running without changes rewrites the same bytes.
 *
 *   pnpm --filter @degen/sdk vectors:emoji          # rewrite the file
 *   pnpm --filter @degen/sdk vectors:emoji --check  # fail if the file is stale
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '@noble/hashes/sha2.js';
import { BECH32 } from '@degen/config';
import { toBech32 } from '../src/address.ts';
import { concatBytes, toHex, utf8Encode } from '../src/bytes.ts';
import { DegenError } from '../src/errors.ts';
import {
  EMOJI_ADDRESS_LENGTH,
  EMOJI_ADDRESS_VERSION,
  EMOJI_ALPHABET,
  fromEmojiAddress,
  toEmojiAddress,
} from '../src/emoji.ts';

export interface EmojiValidCase {
  name: string;
  address: string;
  addressHex: string;
  emoji: string;
}

export interface EmojiInputCase {
  name: string;
  input: string;
  address: string;
}

export interface EmojiInvalidCase {
  name: string;
  input: string;
  error: 'NOT_EMOJI_ADDRESS' | 'WRONG_LENGTH' | 'BAD_CHECKSUM';
}

export interface EmojiVectors {
  version: number;
  prefix: string;
  checksum: string;
  alphabet: string[];
  valid: EmojiValidCase[];
  inputs: EmojiInputCase[];
  invalid: EmojiInvalidCase[];
}

const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../config/vectors/emoji-address.json',
);

function bytesOf(label: string): Uint8Array {
  return sha256(utf8Encode(`degen-emoji-address-test ${label}`)).slice(0, 20);
}

function errorCode(input: string): string {
  try {
    fromEmojiAddress(input);
    return 'OK';
  } catch (e) {
    return e instanceof DegenError ? e.code : 'UNKNOWN';
  }
}

export function generateEmojiVectors(): EmojiVectors {
  const prefix: string = BECH32.accAddr;
  const raw: Array<{ name: string; data: Uint8Array }> = [
    { name: 'all zero bytes', data: new Uint8Array(20) },
    { name: 'all 0xff bytes', data: new Uint8Array(20).fill(0xff) },
    { name: 'bytes 0x00..0x13', data: Uint8Array.from({ length: 20 }, (_, i) => i) },
    { name: 'bytes 0xec..0xff', data: Uint8Array.from({ length: 20 }, (_, i) => 0xec + i) },
    ...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `hashed address ${i}`, data: bytesOf(`${i}`) })),
  ];
  const valid = raw.map(({ name, data }) => {
    const address = toBech32(data, prefix);
    const emoji = toEmojiAddress(address);
    if ([...emoji].length !== EMOJI_ADDRESS_LENGTH) throw new Error(`length self-check: ${name}`);
    if (fromEmojiAddress(emoji) !== address) throw new Error(`round-trip self-check: ${name}`);
    return { name, address, addressHex: toHex(data), emoji };
  });

  const base = valid[4];
  if (!base) throw new Error('missing the base case');
  const list = [...base.emoji];
  const at = (i: number): string => {
    const e = list.at(i);
    if (e === undefined) throw new Error(`no emoji at ${i}`);
    return e;
  };
  const glyph = (b: number): string => {
    const e = EMOJI_ALPHABET[b];
    if (e === undefined) throw new Error(`no emoji for byte ${b}`);
    return e;
  };
  const swapped = (i: number, j: number) => {
    const l = [...list];
    l[i] = at(j);
    l[j] = at(i);
    return l.join('');
  };
  const replaced = (i: number) => {
    const l = [...list];
    l[i] = glyph((EMOJI_ALPHABET.indexOf(at(i)) + 1) % 256);
    return l.join('');
  };
  const groups = (n: number) =>
    Array.from({ length: Math.ceil(list.length / n) }, (_, k) =>
      list.slice(k * n, k * n + n).join(''),
    );
  const withVs16 = list.map((e) => `${e}\uFE0F`).join('');

  const inputs: EmojiInputCase[] = [
    { name: 'groups of 4 with spaces', input: groups(4).join(' '), address: base.address },
    { name: 'two lines', input: groups(11).join('\n'), address: base.address },
    { name: 'VS16 after every emoji', input: withVs16, address: base.address },
    { name: 'leading and trailing spaces', input: `  ${base.emoji} `, address: base.address },
  ];
  for (const c of inputs) {
    if (fromEmojiAddress(c.input) !== c.address) throw new Error(`input self-check: ${c.name}`);
  }

  // The same bytes with the checksum of another network prefix.
  const otherPrefix = prefix === 'cosmos' ? 'osmo' : 'cosmos';
  const payload = Uint8Array.from(list.slice(0, 20).map((e) => EMOJI_ALPHABET.indexOf(e)));
  const otherSum = sha256(
    concatBytes(utf8Encode(`emoji-address/v${EMOJI_ADDRESS_VERSION}/${otherPrefix}`), payload),
  ).slice(0, 2);
  const otherNetwork = list.slice(0, 20).join('') + [...otherSum].map(glyph).join('');

  const invalid: EmojiInvalidCase[] = [
    { name: 'one emoji changed', input: replaced(7), error: 'BAD_CHECKSUM' },
    { name: 'checksum emoji changed', input: replaced(21), error: 'BAD_CHECKSUM' },
    { name: 'two neighbours swapped', input: swapped(3, 4), error: 'BAD_CHECKSUM' },
    { name: 'checksum of another network prefix', input: otherNetwork, error: 'BAD_CHECKSUM' },
    { name: 'last emoji missing', input: list.slice(0, -1).join(''), error: 'WRONG_LENGTH' },
    { name: 'one emoji too many', input: base.emoji + at(0), error: 'WRONG_LENGTH' },
    { name: 'empty after spaces', input: ' \u200D ', error: 'WRONG_LENGTH' },
    {
      name: 'an emoji outside the alphabet',
      input: `\u{1F600}${list.slice(1).join('')}`,
      error: 'NOT_EMOJI_ADDRESS',
    },
    {
      name: 'a skin tone modifier',
      input: `${at(0)}\u{1F3FD}${list.slice(1).join('')}`,
      error: 'NOT_EMOJI_ADDRESS',
    },
    { name: 'a bech32 address', input: base.address, error: 'NOT_EMOJI_ADDRESS' },
  ];
  for (const c of invalid) {
    const got = errorCode(c.input);
    if (got !== c.error) throw new Error(`invalid self-check: ${c.name}: ${got}`);
  }

  return {
    version: EMOJI_ADDRESS_VERSION,
    prefix,
    checksum: `sha256(utf8("emoji-address/v${EMOJI_ADDRESS_VERSION}/" + prefix) || addressBytes)[0..2]`,
    alphabet: [...EMOJI_ALPHABET],
    valid,
    inputs,
    invalid,
  };
}

const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const json = `${JSON.stringify(generateEmojiVectors(), null, 2)}\n`;
  if (process.argv.includes('--check')) {
    const current = readFileSync(OUT, 'utf8');
    if (current !== json) {
      console.error('emoji-address.json is stale: run pnpm --filter @degen/sdk vectors:emoji');
      process.exit(1);
    }
    console.log('emoji-address.json is up to date');
  } else {
    writeFileSync(OUT, json);
    console.log(`wrote ${OUT}`);
  }
}
