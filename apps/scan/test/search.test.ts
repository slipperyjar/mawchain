import { describe, expect, it } from 'vitest';
import { TLD, toBech32, toEmojiAddress } from '@degen/sdk';
import { BECH32 } from '@degen/config';
import { detectQuery, pathFor, resultPath } from '../src/lib/search';

const HASH = 'ab'.repeat(32);
const ACCOUNT = toBech32(new Uint8Array(20).fill(1));
const TA = toBech32(new Uint8Array(32).fill(2));
const VALOPER = toBech32(new Uint8Array(20).fill(3), BECH32.valAddr);

describe('detectQuery', () => {
  it('ignores empty input', () => {
    expect(detectQuery('')).toBeNull();
    expect(detectQuery('   ')).toBeNull();
  });

  it('detects tx hashes with or without 0x, any case', () => {
    expect(detectQuery(HASH)).toEqual({ kind: 'tx', hash: HASH.toUpperCase() });
    expect(detectQuery(`0x${HASH}`)).toEqual({ kind: 'tx', hash: HASH.toUpperCase() });
    expect(detectQuery(`  ${HASH.toUpperCase()}  `)).toEqual({
      kind: 'tx',
      hash: HASH.toUpperCase(),
    });
    expect(detectQuery(HASH.slice(2))).toEqual({ kind: 'text', q: HASH.slice(2) });
  });

  it('detects block heights', () => {
    expect(detectQuery('42')).toEqual({ kind: 'block', height: 42 });
    expect(detectQuery(`#${1337}`)).toEqual({ kind: 'block', height: 1337 });
    expect(detectQuery('0')).toEqual({ kind: 'text', q: '0' });
    expect(detectQuery('9999999999999999')).toEqual({ kind: 'text', q: '9999999999999999' });
  });

  it('detects accounts, TAs and validators by bech32 length and prefix', () => {
    expect(detectQuery(ACCOUNT)).toEqual({ kind: 'address', address: ACCOUNT });
    expect(detectQuery(ACCOUNT.toUpperCase())).toEqual({ kind: 'address', address: ACCOUNT });
    expect(detectQuery(TA)).toEqual({ kind: 'ta', address: TA });
    expect(detectQuery(VALOPER)).toEqual({ kind: 'validator', operator: VALOPER });
  });

  it('rejects a bech32 string with a broken checksum as an address', () => {
    const broken = ACCOUNT.slice(0, -1) + (ACCOUNT.endsWith('q') ? 'p' : 'q');
    expect(detectQuery(broken)).toEqual({ kind: 'text', q: broken });
  });

  it('detects emoji addresses and falls back to text for broken ones', () => {
    const emoji = toEmojiAddress(ACCOUNT);
    expect(detectQuery(emoji)).toEqual({ kind: 'address', address: ACCOUNT });
    expect(detectQuery(` ${[...emoji].join(' ')} `)).toEqual({ kind: 'address', address: ACCOUNT });
    const broken = [...emoji].slice(0, -1).join('');
    expect(detectQuery(broken)).toEqual({ kind: 'text', q: broken });
  });

  it('detects names by TLD and normalizes them', () => {
    expect(detectQuery(`Anon${TLD}`)).toEqual({ kind: 'name', name: 'anon' });
    expect(detectQuery(`a${TLD}`)).toEqual({ kind: 'text', q: `a${TLD}` });
    expect(detectQuery(`bad_name${TLD}`)).toEqual({ kind: 'text', q: `bad_name${TLD}` });
  });

  it('falls back to free text for symbols', () => {
    expect(detectQuery('TRNCH')).toEqual({ kind: 'text', q: 'TRNCH' });
    expect(detectQuery('trench rat')).toEqual({ kind: 'text', q: 'trench rat' });
  });
});

describe('pathFor / resultPath', () => {
  it('maps every detected kind to its route', () => {
    expect(pathFor({ kind: 'tx', hash: 'AB' })).toBe('/tx/AB');
    expect(pathFor({ kind: 'block', height: 7 })).toBe('/block/7');
    expect(pathFor({ kind: 'address', address: ACCOUNT })).toBe(`/address/${ACCOUNT}`);
    expect(pathFor({ kind: 'ta', address: TA })).toBe(`/token/${TA}`);
    expect(pathFor({ kind: 'validator', operator: VALOPER })).toBe(`/validator/${VALOPER}`);
    expect(pathFor({ kind: 'name', name: 'anon' })).toBe('/name/anon');
    expect(pathFor({ kind: 'text', q: 'x' })).toBeNull();
  });

  it('maps API search results and encodes ids', () => {
    expect(resultPath({ kind: 'token', id: TA })).toBe(`/token/${TA}`);
    expect(resultPath({ kind: 'collection', id: TA })).toBe(`/collection/${TA}`);
    expect(resultPath({ kind: 'pool', id: '3' })).toBe('/pool/3');
    expect(resultPath({ kind: 'name', id: 'anon' })).toBe('/name/anon');
    expect(resultPath({ kind: 'address', id: ACCOUNT })).toBe(`/address/${ACCOUNT}`);
    expect(resultPath({ kind: 'tx', id: 'AB' })).toBe('/tx/AB');
    expect(resultPath({ kind: 'block', id: '9' })).toBe('/block/9');
    expect(resultPath({ kind: 'other', id: 'a/b?c' })).toBe('/search?q=a%2Fb%3Fc');
  });
});
