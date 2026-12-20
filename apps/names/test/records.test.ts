import { describe, expect, it } from 'vitest';
import { deriveCollectionAddress } from '@degen/sdk/ta';
import {
  EMPTY_RECORDS,
  avatarRef,
  linkLabel,
  normalizeRecords,
  parseAvatar,
  safeHref,
  toRecordsInput,
  validateRecords,
} from '../src/lib/records';

const OWNER = 'maw1cz5y326xrw6d4r4vuyduf47ujvccv92x5ge9ks';
const COLLECTION = deriveCollectionAddress(OWNER, '00'.repeat(32));

describe('avatar reference', () => {
  it('parses nft:{collection}/{id}', () => {
    expect(parseAvatar(avatarRef(COLLECTION, '7'))).toEqual({ collection: COLLECTION, id: '7' });
    expect(parseAvatar(`nft:${COLLECTION}/0`)).toEqual({ collection: COLLECTION, id: '0' });
  });

  it('refuses malformed references', () => {
    expect(parseAvatar(`nft:${COLLECTION}/07`)).toBeNull();
    expect(parseAvatar(`nft:${COLLECTION}/-1`)).toBeNull();
    expect(parseAvatar(`nft:${OWNER}/1`)).toBeNull(); // an account, not a collection
    expect(parseAvatar(`https://example.com/a.png`)).toBeNull();
    expect(parseAvatar('')).toBeNull();
  });
});

describe('records input', () => {
  it('fills missing fields with empty strings', () => {
    expect(toRecordsInput(undefined)).toEqual(EMPTY_RECORDS);
    expect(toRecordsInput({ x: 'https://x.com/anon' })).toEqual({
      ...EMPTY_RECORDS,
      x: 'https://x.com/anon',
    });
  });

  it('trims values and normalizes line endings', () => {
    expect(
      normalizeRecords({ ...EMPTY_RECORDS, x: ' https://x.com/a ', text: ' gm\r\nwagmi ' }),
    ).toEqual({
      ...EMPTY_RECORDS,
      x: 'https://x.com/a',
      text: 'gm\nwagmi',
    });
  });
});

describe('validateRecords', () => {
  const v = (r: Partial<typeof EMPTY_RECORDS>) =>
    validateRecords(OWNER, 'anon', { ...EMPTY_RECORDS, ...r });

  it('accepts empty and well-formed records', () => {
    expect(v({})).toEqual({});
    expect(
      v({
        avatar: avatarRef(COLLECTION, '1'),
        x: 'https://x.com/anon',
        telegram: 'https://t.me/anon',
        website: 'https://anon.example',
        text: 'gm\nI dig trenches',
      }),
    ).toEqual({});
  });

  it('refuses links outside the allowlist or scheme', () => {
    const e = v({
      x: 'https://evil.example/anon',
      telegram: 'http://t.me/anon',
      website: 'javascript:alert(1)',
    });
    expect(Object.keys(e).sort()).toEqual(['telegram', 'website', 'x']);
  });

  it('refuses a malformed avatar', () => {
    expect(v({ avatar: 'nft:nope/1' })).toEqual({ avatar: 'Pick one of your NFTs' });
  });

  it('caps text and refuses invisible characters', () => {
    expect(v({ text: 'a'.repeat(257) }).text).toMatch(/256/);
    expect(v({ text: 'a'.repeat(256) })).toEqual({});
    expect(v({ text: 'gm‮evil' }).text).toMatch(/invisible/);
    expect(v({ text: 'gm​there' }).text).toMatch(/invisible/);
  });
});

describe('links', () => {
  it('labels links by host and path', () => {
    expect(linkLabel('https://x.com/anon')).toBe('x.com/anon');
    expect(linkLabel('https://anon.example/')).toBe('anon.example');
    expect(linkLabel('https://anon.example/a/?q=1#f')).toBe('anon.example/a');
  });

  it('renders only plain https links', () => {
    expect(safeHref('https://x.com/anon')).toBe('https://x.com/anon');
    expect(safeHref('http://x.com/anon')).toBeNull();
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('https://user:pass@x.com/')).toBeNull();
    expect(safeHref('not a url')).toBeNull();
  });
});
