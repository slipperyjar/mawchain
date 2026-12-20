import { describe, expect, it } from 'vitest';
import {
  cleanMultiline,
  cleanText,
  hasUnsafeChars,
  isPlaceholderUrl,
  safeHttpUrl,
  urlHost,
} from '../src/lib/sanitize';

const RLO = String.fromCharCode(0x202e);
const ZWSP = String.fromCharCode(0x200b);
const BOM = String.fromCharCode(0xfeff);
const BEL = String.fromCharCode(0x07);
const LSEP = String.fromCharCode(0x2028);

describe('untrusted text (00 §9.6)', () => {
  it('strips bidi overrides, zero-width and control characters', () => {
    expect(cleanText(`Trench${ZWSP} Rat${RLO}gnp.exe${BOM}${BEL}`)).toBe('Trench Ratgnp.exe');
    expect(hasUnsafeChars(`a${RLO}b`)).toBe(true);
    expect(hasUnsafeChars('plain')).toBe(false);
  });

  it('collapses whitespace on one line and clips by code points', () => {
    expect(cleanText('  a\n\tb   c  ')).toBe('a b c');
    expect(cleanText(`x${LSEP}y`)).toBe('xy');
    expect(cleanText('abcdef', 4)).toBe('abc…');
  });

  it('keeps line breaks in multi-line text but limits blank lines', () => {
    expect(cleanMultiline('one\r\n\r\n\r\n\r\ntwo')).toBe('one\n\ntwo');
  });

  it('allows only credential-free http(s) URLs', () => {
    expect(safeHttpUrl('https://example.com/x')).toBe('https://example.com/x');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,hi')).toBeNull();
    expect(safeHttpUrl('https://user:pw@example.com')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
    expect(isPlaceholderUrl('https://t.me/<handle>')).toBe(true);
    expect(urlHost('https://www.example.com/a')).toBe('example.com');
  });
});
