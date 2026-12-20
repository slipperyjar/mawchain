/**
 * The deploy form mirrors x/token validation (01 §6). The cases below are the ones of
 * chain/x/token/types/validation_test.go, so a drift between the chain and the form shows here.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TOKEN_RULES,
  charCount,
  isUnsafeCodePoint,
  normalizeSymbolInput,
  validateCreate,
  validateDescription,
  validateImageSha256,
  validateImageUri,
  validateName,
  validateSymbol,
  validateTelegramLink,
  validateWebsite,
  validateXLink,
  type CreateFields,
} from '../src/lib/validate';

const UNSAFE: Record<string, number> = {
  NUL: 0x0000,
  TAB: 0x0009,
  LF: 0x000a,
  DEL: 0x007f,
  'C1 NEL': 0x0085,
  NBSP: 0x00a0,
  'soft hyphen': 0x00ad,
  'Hangul filler': 0x3164,
  'braille blank': 0x2800,
  ZWSP: 0x200b,
  ZWNJ: 0x200c,
  ZWJ: 0x200d,
  LRM: 0x200e,
  RLM: 0x200f,
  'line separator': 0x2028,
  'para separator': 0x2029,
  LRE: 0x202a,
  RLE: 0x202b,
  PDF: 0x202c,
  LRO: 0x202d,
  RLO: 0x202e,
  'narrow NBSP': 0x202f,
  'word joiner': 0x2060,
  LRI: 0x2066,
  RLI: 0x2067,
  FSI: 0x2068,
  PDI: 0x2069,
  'ideographic sp': 0x3000,
  BOM: 0xfeff,
  'private use': 0xe000,
};

const VALID: CreateFields = {
  name: 'Pepe the Frog 🐸',
  symbol: 'PEPE',
  description: 'First line\nsecond line 🐸',
  imageUri: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
  imageSha256: 'ab'.repeat(32),
  x: 'https://x.com/degen',
  telegram: 'https://t.me/degen',
  website: 'https://degen.example/path?q=1',
};

describe('unsafe characters (x/token IsUnsafeRune)', () => {
  it.each(Object.entries(UNSAFE))('%s is refused', (_name, cp) => {
    expect(isUnsafeCodePoint(cp)).toBe(true);
  });
  it.each([' ', 'a', 'Z', '0', '$', '🐸', 'é', '\u0416', '中', '́'])('%s is allowed', (ch) => {
    expect(isUnsafeCodePoint(ch.codePointAt(0) as number)).toBe(false);
  });
});

describe('symbol', () => {
  it.each(['A', 'PEPE', 'DOGE2', 'ABCDEFGHIJ', '0'])('accepts %s', (s) => {
    expect(validateSymbol(s)).toBeNull();
  });
  it.each([
    '',
    'pepe',
    'PEPE!',
    'ABCDEFGHIJK',
    'PE PE',
    '\u03A1\u0395\u03A1\u0395',
    'PEPE​',
    '$PEPE',
  ])('refuses %j', (s) => {
    expect(validateSymbol(s)).not.toBeNull();
  });
  it('auto-uppercases and drops anything else while typing', () => {
    expect(normalizeSymbolInput('pe pe$1\u03A1\u0395')).toBe('PEPE1');
    expect(normalizeSymbolInput('abcdefghijklmn')).toBe('ABCDEFGHIJ');
  });
});

describe('name', () => {
  it.each(['Pepe', 'Pepe the Frog 🐸', '\u0416\u0430\u0431\u0430', 'a'.repeat(32), 'a b', 'Café'])(
    'accepts %j',
    (n) => {
      expect(validateName(n)).toBeNull();
    },
  );
  it('counts characters, not UTF-16 units or bytes', () => {
    expect(validateName('\u0416'.repeat(32))).toBeNull();
    expect(charCount('🐸🐸')).toBe(2);
    expect(validateName('🐸'.repeat(32))).toBeNull();
    expect(validateName('🐸'.repeat(33))).not.toBeNull();
  });
  it.each(['', 'a'.repeat(33), ' Pepe', 'Pepe ', 'Pe\ud800pe'])('refuses %j', (n) => {
    expect(validateName(n)).not.toBeNull();
  });
  it.each(Object.entries(UNSAFE))('refuses a name with %s inside', (_name, cp) => {
    expect(validateName(`Pe${String.fromCodePoint(cp)}pe`)).not.toBeNull();
  });
});

describe('metadata', () => {
  it('accepts the chain test metadata and all-empty optional fields', () => {
    expect(validateCreate(VALID)).toEqual({});
    expect(
      validateCreate({
        ...VALID,
        description: '',
        imageUri: '',
        imageSha256: '',
        x: '',
        telegram: '',
        website: '',
      }),
    ).toEqual({});
  });

  const cases: Array<[string, Partial<CreateFields>, keyof CreateFields]> = [
    ['description too long', { description: 'a'.repeat(281) }, 'description'],
    ['description RLO', { description: 'abc‮gpj.exe' }, 'description'],
    ['description ZWSP', { description: 'a​b' }, 'description'],
    ['description CR', { description: 'a\rb' }, 'description'],
    ['description tab', { description: 'a\tb' }, 'description'],
    ['image http', { imageUri: 'http://img.example/a.png' }, 'imageUri'],
    ['image javascript', { imageUri: 'javascript:alert(1)' }, 'imageUri'],
    ['image data', { imageUri: 'data:image/png;base64,AAAA' }, 'imageUri'],
    ['image ar not in params', { imageUri: 'ar://abc' }, 'imageUri'],
    ['image userinfo', { imageUri: 'https://user:pw@img.example/a.png' }, 'imageUri'],
    ['image too long', { imageUri: `https://img.example/${'a'.repeat(512)}` }, 'imageUri'],
    ['image space', { imageUri: 'https://img.example/a b.png' }, 'imageUri'],
    ['image unicode', { imageUri: 'https://\u0456mg.example/a.png' }, 'imageUri'],
    ['image no host', { imageUri: 'https:///a.png' }, 'imageUri'],
    ['image relative', { imageUri: '/a.png' }, 'imageUri'],
    ['sha256 uppercase', { imageSha256: 'AB'.repeat(32) }, 'imageSha256'],
    ['sha256 short', { imageSha256: 'abcd' }, 'imageSha256'],
    ['x wrong host', { x: 'https://evil.example/degen' }, 'x'],
    ['x lookalike', { x: 'https://x.com.evil.example/degen' }, 'x'],
    ['x userinfo trick', { x: 'https://x.com@evil.example/degen' }, 'x'],
    ['x http', { x: 'http://x.com/degen' }, 'x'],
    ['telegram wrong host', { telegram: 'https://telegram.example/degen' }, 'telegram'],
    ['website javascript', { website: 'javascript:alert(1)' }, 'website'],
    ['website http', { website: 'http://degen.example' }, 'website'],
    ['website too long', { website: `https://degen.example/${'a'.repeat(256)}` }, 'website'],
    ['website control', { website: 'https://degen.example/\x01' }, 'website'],
    ['website opaque', { website: 'https:degen.example' }, 'website'],
    ['website bidi in path', { website: 'https://degen.example/‮' }, 'website'],
    ['telegram userinfo empty', { telegram: 'https://@t.me/degen' }, 'telegram'],
  ];
  it.each(cases)('refuses %s', (_name, patch, field) => {
    const errors = validateCreate({ ...VALID, ...patch });
    expect(Object.keys(errors)).toEqual([field]);
  });

  it('accepts every listed X host, case-insensitive', () => {
    for (const x of [
      'https://X.com/a',
      'https://twitter.com/a',
      'https://mobile.twitter.com/a',
      'https://www.x.com/a',
    ]) {
      expect(validateXLink(x)).toBeNull();
    }
    expect(validateTelegramLink('https://T.ME/degen')).toBeNull();
    expect(validateWebsite('HTTPS://degen.example:443/a?b=%zz')).toBeNull();
  });

  it('follows the live chain params: description length and image schemes', () => {
    expect(validateDescription('a'.repeat(300), 320)).toBeNull();
    expect(validateImageUri('ar://bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U')).not.toBeNull();
    expect(
      validateImageUri('ar://bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U', ['https', 'ipfs', 'ar']),
    ).toBeNull();
    expect(
      validateCreate(
        { ...VALID, description: 'a'.repeat(300) },
        { ...DEFAULT_TOKEN_RULES, maxDescriptionLen: 320 },
      ),
    ).toEqual({});
  });

  it('the local media host (http) is not an allowed image link', () => {
    expect(validateImageUri('http://localhost:8080/media/abc.webp')).not.toBeNull();
    expect(validateImageSha256('')).toBeNull();
  });
});
