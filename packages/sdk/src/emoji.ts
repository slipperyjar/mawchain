/**
 * Emoji addresses (02 §8.1): a second way to write an account address. The 20 address bytes map
 * one to one onto a fixed alphabet of 256 emoji, followed by 2 checksum emoji, 22 in all. It is a
 * display and input format only: the chain, every tx and every API keep the bech32 `maw1…` form,
 * and every field that accepts an address converts an emoji address back before anything is built.
 *
 * The alphabet is version 1 and frozen: changing it changes every emoji address. Each entry is a
 * single code point with default emoji presentation (no variation selector, no ZWJ, no skin tone),
 * from Emoji 11.0 or earlier, picked to look different from every other entry.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { BECH32 } from '@degen/config';
import { ADDRESS_LENGTH, assertAddress, fromBech32, toBech32 } from './address.ts';
import { concatBytes, utf8Encode } from './bytes.ts';
import { AddressError } from './errors.ts';

export const EMOJI_ADDRESS_VERSION = 1;
/** Checksum emoji after the address bytes. */
export const EMOJI_CHECKSUM_LENGTH = 2;
/** Emoji in an emoji address: 20 address bytes + 2 checksum. */
export const EMOJI_ADDRESS_LENGTH = ADDRESS_LENGTH + EMOJI_CHECKSUM_LENGTH;

// 16 rows of 16; the position of an emoji is the byte it stands for (0x00 first).
const ROWS = [
  '🐵🐶🐺🦊🐱🦁🐯🐴🦄🦓🐮🐷🐑🦍🐫🦒',
  '🐘🦏🦛🐭🐰🦔🦇🐻🐨🐼🐔🐥🐦🐧🦅🦆',
  '🦉🦚🦜🐸🐊🐢🐍🐲🦖🐳🐠🐡🦈🐙🐚🦀',
  '🦐🐌🦋🐛🐜🐝🐞🦂🐾🌸🌹🌻🌷🌱🌲🌴',
  '🌵🍀🍁🍄🌾🍇🍉🍊🍋🍌🍍🍎🍐🥨🍒🍓',
  '🥞🥥🥑🍆🥕🌽🥦🥜🥐🥖🧀🥓🍔🍟🍕🌭',
  '🌮🥚🍿🍣🍜🥟🍦🍩🍪🎂🍙🍫🍬🍭🍯🥛',
  '☕🍷🍗🍹🍺🥤🥢🌍🧭🌋🏠🏰🎡🎢🎪💈',
  '🚂🚄🚌🚑🚒⛲🧱🚗🚚🚜🛵🚲🛹⛽🚨🚦',
  '🛑🚧⚓⛵🚢🚁🚀🛸🛫🧳⌛🔦⏰🌙🌞⭐',
  '⛅🏹🌈☔⚡⛄🔥💧🌊🎃🎆🧨✨🎈🎉🎀',
  '🎁🎫🏆🏅⚽🧮🏀🏈🎾🥏🎳🏓💳🥊⛳🎣',
  '🎿🛷🥌🎯🎱🔮🎮🎰🎲🧩🧸🃏🎭🎨🧶👓',
  '👑🎩🛁🧢📮💎🔔📣🎤🎧📻👕🎺🎸📈🥁',
  '📱🔋💻💾📷📺🔍💡🧺📚📜💰📦📌📎🔒',
  '🔑🔨🧯🔗🧲🧪🧬🔭📡🚪🧹🛒🗿👟🎒🎬',
];

/** The 256 emoji of version 1; index = byte value. */
export const EMOJI_ALPHABET: readonly string[] = Object.freeze(ROWS.flatMap((row) => [...row]));

const INDEX: ReadonlyMap<string, number> = new Map(EMOJI_ALPHABET.map((e, i) => [e, i]));

// Characters a keyboard, a font or a chat app may add around emoji: whitespace, variation
// selectors (U+FE0E, U+FE0F), ZWJ and other zero-width characters, bidi marks.
const IGNORED_RE = /[\s\uFE0E\uFE0F\u200B-\u200F\u2060\uFEFF]/gu;
const PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;

function checksum(prefix: string, payload: Uint8Array): Uint8Array {
  const tag = utf8Encode(`emoji-address/v${EMOJI_ADDRESS_VERSION}/${prefix}`);
  return sha256(concatBytes(tag, payload)).slice(0, EMOJI_CHECKSUM_LENGTH);
}

function encode(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += EMOJI_ALPHABET[b] ?? '';
  return out;
}

/**
 * The emoji address of an account address (`maw1…`, 20 bytes). Throws AddressError for anything
 * else, a token address included.
 */
export function toEmojiAddress(address: string): string {
  assertAddress(address, 'account');
  const { prefix, data } = fromBech32(address);
  return encode(data) + encode(checksum(prefix, data));
}

/** The emoji of a string with the ignored characters dropped, one entry per code point. */
function symbols(input: string): string[] {
  return [...input.replace(IGNORED_RE, '')];
}

/**
 * The account address (`maw1…`) an emoji address stands for. Spaces, line breaks and variation
 * selectors are ignored. Throws AddressError: `NOT_EMOJI_ADDRESS` (a symbol outside the alphabet),
 * `WRONG_LENGTH`, `BAD_CHECKSUM` (a typo, or an emoji address of another network).
 */
export function fromEmojiAddress(input: string): string {
  const list = symbols(input);
  const bytes = new Uint8Array(list.length);
  for (const [i, symbol] of list.entries()) {
    const v = INDEX.get(symbol);
    if (v === undefined) {
      throw new AddressError(
        'NOT_EMOJI_ADDRESS',
        `${symbol} at position ${i + 1} is not in the emoji address alphabet`,
      );
    }
    bytes[i] = v;
  }
  if (bytes.length !== EMOJI_ADDRESS_LENGTH) {
    throw new AddressError(
      'WRONG_LENGTH',
      `an emoji address has ${EMOJI_ADDRESS_LENGTH} emoji, this one has ${bytes.length}`,
    );
  }
  const payload = bytes.slice(0, ADDRESS_LENGTH);
  const sum = checksum(BECH32.accAddr, payload);
  if (sum.some((b, i) => b !== bytes[ADDRESS_LENGTH + i])) {
    throw new AddressError(
      'BAD_CHECKSUM',
      'This emoji address has a typo or belongs to another network',
    );
  }
  return toBech32(payload, BECH32.accAddr);
}

/** Whether a typed value should be read as an emoji address (it carries a pictograph). */
export function looksLikeEmojiAddress(input: string): boolean {
  return PICTOGRAPHIC_RE.test(input);
}

/** A valid emoji address of this network. */
export function isEmojiAddress(input: string): boolean {
  try {
    fromEmojiAddress(input);
    return true;
  } catch {
    return false;
  }
}

/**
 * An account address from a typed or pasted value: `maw1…` (either case) or an emoji address.
 * Returns the canonical lowercase `maw1…`. Throws AddressError (`IS_TOKEN_ADDRESS` for a TA).
 * Names are not resolved here: use `parseRecipient` for fields that accept names.
 */
export function parseAccountInput(input: string): string {
  const raw = input.trim();
  if (looksLikeEmojiAddress(raw)) return fromEmojiAddress(raw);
  const { prefix, data } = fromBech32(raw);
  const address = toBech32(data, prefix);
  assertAddress(address, 'account');
  return address;
}

/** First and last `n` emoji with an ellipsis, for tight rows; the full form stays one tap away. */
export function shortEmojiAddress(emoji: string, n = 4): string {
  const list = symbols(emoji);
  if (list.length <= n * 2 + 1) return list.join('');
  return `${list.slice(0, n).join('')}…${list.slice(-n).join('')}`;
}
