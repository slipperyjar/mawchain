/** Pure helpers of the indexer: SSRF guard, NFT metadata parsing, phases, retention, validators. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { partitionsToDrop } from '../src/maintenance.ts';
import { parseMetadata } from '../src/metadata.ts';
import { phasesFromEvent, tokenUri } from '../src/nft.ts';
import { urlAliases } from '@degen/service-shared';
import {
  applyAliases,
  checkUrl,
  displayUrl,
  isPrivateAddress,
  resolveUri,
  UnsafeUrlError,
} from '../src/safe-fetch.ts';
import { consAddress, rateToBps } from '../src/validators.ts';

const GW = 'https://ipfs.io/ipfs/';

describe('safe fetch (SSRF guard)', () => {
  it('flags private, loopback, link-local and mapped addresses', () => {
    for (const ip of [
      '10.1.2.3',
      '127.0.0.1',
      '169.254.169.254',
      '192.168.1.1',
      '172.16.0.1',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111'])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('allows only public https URLs without userinfo or custom ports', () => {
    expect(checkUrl('https://example.com/a.json', false).toString()).toBe(
      'https://example.com/a.json',
    );
    for (const bad of [
      'http://example.com/',
      'https://user:pw@example.com/',
      'https://example.com:8443/',
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://localhost/',
      'https://meta.internal/',
      'file:///etc/passwd',
      'not a url',
    ])
      expect(() => checkUrl(bad, false), bad).toThrow(UnsafeUrlError);
    // localnet mode allows plain http and loopback
    expect(checkUrl('http://127.0.0.1:8080/x', true).hostname).toBe('127.0.0.1');
  });

  it('rewrites ipfs:// through the gateway', () => {
    expect(resolveUri('ipfs://bafy/1.json', GW)).toBe(`${GW}bafy/1.json`);
    expect(resolveUri('ipfs://ipfs/bafy/1.json', GW)).toBe(`${GW}bafy/1.json`);
    expect(resolveUri('https://x.io/1.json', GW)).toBe('https://x.io/1.json');
  });
});

describe('NFT metadata', () => {
  it('keeps name, safe image and unique cleaned attributes', () => {
    const m = parseMetadata(
      JSON.stringify({
        name: 'Trench‮ #1​',
        image: 'ipfs://bafy/1.png',
        attributes: [
          { trait_type: 'Background', value: 'Mud' },
          { trait_type: 'Background', value: 'Dup' },
          { trait_type: 'Level', value: 3 },
          { trait_type: '', value: 'x' },
          { trait_type: 'Bad', value: { nested: true } },
          'junk',
        ],
      }),
      GW,
    );
    expect(m.name).toBe('Trench #1');
    expect(m.image).toBe(`${GW}bafy/1.png`);
    expect(m.attributes).toEqual([
      { trait_type: 'Background', value: 'Mud' },
      { trait_type: 'Level', value: '3' },
    ]);
  });

  it('drops unsafe images and rejects non-objects', () => {
    expect(
      parseMetadata(JSON.stringify({ image: 'http://169.254.169.254/latest' }), GW).image,
    ).toBeNull();
    expect(parseMetadata(JSON.stringify({ image: 'javascript:alert(1)' }), GW).image).toBeNull();
    expect(() => parseMetadata('[1,2]', GW)).toThrow(/object/);
    expect(() => parseMetadata('{', GW)).toThrow(/JSON/);
  });
});

describe('display URLs and localnet media aliases (P15, 02 §7)', () => {
  const policy = { ipfsGateway: 'https://gw.example/ipfs/', allowPrivate: false, aliases: [] };
  const local = {
    ipfsGateway: 'https://gw.example/ipfs/',
    allowPrivate: true,
    aliases: urlAliases('https://media.degen.example=http://127.0.0.1:8080/media/'),
  };

  it('parses METADATA_URL_ALIAS pairs and refuses garbage', () => {
    expect(urlAliases(undefined)).toEqual([]);
    expect(
      urlAliases('https://a.example/=http://b:1/x, https://c.example=https://d.example/y/'),
    ).toEqual([
      { from: 'https://a.example', to: 'http://b:1/x' },
      { from: 'https://c.example', to: 'https://d.example/y' },
    ]);
    expect(() => urlAliases('media=http://x')).toThrow(/METADATA_URL_ALIAS/);
  });

  it('an alias rewrites only its own path prefix', () => {
    const aliases = local.aliases;
    expect(applyAliases('https://media.degen.example/collections/ab/1.json', aliases)).toBe(
      'http://127.0.0.1:8080/media/collections/ab/1.json',
    );
    expect(applyAliases('https://media.degen.example.evil.com/x.json', aliases)).toBe(
      'https://media.degen.example.evil.com/x.json',
    );
  });

  it('collection images: https as is, ipfs through the gateway, the rest is null', () => {
    expect(displayUrl('https://img.example/a.webp', policy)).toBe('https://img.example/a.webp');
    expect(displayUrl('ipfs://bafyx/a.png', policy)).toBe('https://gw.example/ipfs/bafyx/a.png');
    expect(displayUrl('http://img.example/a.png', policy)).toBeNull();
    expect(displayUrl('data:image/svg+xml;base64,PHN2Zz4=', policy)).toBeNull();
    expect(displayUrl('javascript:alert(1)', policy)).toBeNull();
    expect(displayUrl('', policy)).toBeNull();
    // aliases steer fetches only: the stored display URL stays canonical
    expect(displayUrl('https://media.degen.example/ab.webp', local)).toBe(
      'https://media.degen.example/ab.webp',
    );
  });
});

describe('NFT launch phases', () => {
  it('maps event phases to stored JSON', () => {
    const phases = phasesFromEvent([
      {
        name: 'Allowlist',
        start_time: '2026-12-01T00:00:00Z',
        end_time: '2026-12-02T00:00:00Z',
        price: '1000000',
        per_wallet_limit: 2,
        merkle_root: 'q83v',
      },
      {
        name: 'Public',
        start_time: '2026-12-02T00:00:00Z',
        end_time: null,
        price: '2000000',
        per_wallet_limit: 0,
        merkle_root: '',
      },
    ]);
    expect(phases).toEqual([
      {
        name: 'Allowlist',
        start_time: Date.parse('2026-12-01T00:00:00Z'),
        end_time: Date.parse('2026-12-02T00:00:00Z'),
        price: '1000000',
        per_wallet_limit: 2,
        allowlist: true,
      },
      {
        name: 'Public',
        start_time: Date.parse('2026-12-02T00:00:00Z'),
        end_time: null,
        price: '2000000',
        per_wallet_limit: 0,
        allowlist: false,
      },
    ]);
    expect(phasesFromEvent('nope')).toEqual([]);
  });

  it('token URI: base_uri + id + suffix, else the placeholder', () => {
    expect(tokenUri('ipfs://bafy/', '', '7')).toMatch(/^ipfs:\/\/bafy\/7/);
    expect(tokenUri('', 'ipfs://hidden.json', '7')).toBe('ipfs://hidden.json');
    expect(tokenUri('', '', '7')).toBeNull();
  });
});

describe('retention and validators', () => {
  it('drops only partitions fully below the cutoff', () => {
    const names = [
      'events_raw_0',
      'events_raw_100000',
      'events_raw_200000',
      'events_raw_default',
      'other',
    ];
    expect(partitionsToDrop(names, 200_000)).toEqual(['events_raw_0', 'events_raw_100000']);
    expect(partitionsToDrop(names, 199_999)).toEqual(['events_raw_0']);
  });

  it('consensus address = upper hex sha256(pubkey)[:20]; rate → bps', () => {
    const pk = Buffer.alloc(32, 7).toString('base64');
    const want = createHash('sha256')
      .update(Buffer.alloc(32, 7))
      .digest()
      .subarray(0, 20)
      .toString('hex')
      .toUpperCase();
    expect(consAddress(pk)).toBe(want);
    expect(rateToBps('0.100000000000000000')).toBe(1000);
    expect(rateToBps('0.05')).toBe(500);
    expect(rateToBps(undefined)).toBe(0);
  });
});
