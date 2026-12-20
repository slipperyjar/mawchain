import type { TxEvent } from '@degen/sdk';
import { BRAND, endpoints } from '@degen/config';
import { describe, expect, it } from 'vitest';
import { allowlistsToPublish, missingRoots, phasesForChain } from '../src/create/phasesForChain';
import { royaltyBps } from '../src/create/state';
import { addClockSample, chainNow, clockOffset, resetClock } from '../src/hooks/useChainClock';
import { niceCeil, priceHistogram, scale } from '../src/lib/analytics';
import { expiryFrom } from '../src/lib/durations';
import { createdCollection, mintedIds, withdrawnAmount } from '../src/lib/events';
import { safeImageUrl } from '../src/lib/images';
import { findImitation, skeleton } from '../src/lib/lookalike';
import { baseUriIssue } from '../src/lib/reveal';

describe('images (P15 §5)', () => {
  it('loads https only, loopback http on the localnet, never data: or SVG', () => {
    expect(safeImageUrl('https://media.x/a.webp', 'testnet')).toBe('https://media.x/a.webp');
    expect(safeImageUrl('http://127.0.0.1:8080/media/a.webp', 'local')).toBe(
      'http://127.0.0.1:8080/media/a.webp',
    );
    expect(safeImageUrl('http://127.0.0.1:8080/media/a.webp', 'testnet')).toBeNull();
    expect(safeImageUrl('http://evil.example/a.png', 'local')).toBeNull();
    expect(safeImageUrl('data:image/png;base64,AAAA', 'local')).toBeNull();
    expect(safeImageUrl('https://x.example/a.svg', 'local')).toBeNull();
    expect(safeImageUrl('https://u:p@x.example/a.png', 'local')).toBeNull();
    expect(safeImageUrl('javascript:alert(1)', 'local')).toBeNull();
    // localnet shows the public media host from the local API; other envs keep it as is
    const media = `https://media.${BRAND.domain}/ab12.webp`;
    expect(safeImageUrl(media, 'local')).toBe(`${endpoints('local').api}/media/ab12.webp`);
    expect(safeImageUrl(media, 'testnet')).toBe(media);
    expect(safeImageUrl(`https://media.${BRAND.domain}.evil.example/a.webp`, 'local')).toBe(
      `https://media.${BRAND.domain}.evil.example/a.webp`,
    );
    expect(safeImageUrl(null, 'local')).toBeNull();
  });
});

describe('possible imitation', () => {
  const verified = [{ address: 'maw1v', name: 'Trench Rats', symbol: 'RATS' }];
  it('flags homoglyph and suffix lookalikes of verified collections', () => {
    expect(skeleton('Тrеnch Rаts')).toBe('TRENCHRATS'); // Cyrillic Т, е, а
    expect(
      findImitation({ address: 'a', name: 'Тrеnch Rаts', symbol: 'X', verified: false }, verified),
    ).toEqual(verified[0]);
    expect(
      findImitation(
        { address: 'a', name: 'Trench Rats V2', symbol: 'X', verified: false },
        verified,
      ),
    ).toEqual(verified[0]);
    expect(
      findImitation({ address: 'a', name: 'Other', symbol: 'RAT5', verified: false }, verified),
    ).toEqual(verified[0]);
  });
  it('never flags verified collections, itself or unrelated names', () => {
    expect(
      findImitation(
        { address: 'a', name: 'Trench Rats', symbol: 'RATS', verified: true },
        verified,
      ),
    ).toBeNull();
    expect(
      findImitation(
        { address: 'maw1v', name: 'Trench Rats', symbol: 'RATS', verified: false },
        verified,
      ),
    ).toBeNull();
    expect(
      findImitation({ address: 'a', name: 'Mud Dogs', symbol: 'DOGS', verified: false }, verified),
    ).toBeNull();
    expect(
      findImitation({ address: 'a', name: 'Rat', symbol: 'R', verified: false }, verified),
    ).toBeNull();
  });
});

describe('analytics math', () => {
  it('bins listing prices with integer widths; the dearest lands in the last bin', () => {
    const bins = priceHistogram([10n, 11n, 50n, 100n], 4);
    expect(bins.map((b) => [b.lo, b.hi, b.count])).toEqual([
      [10n, 33n, 2],
      [33n, 56n, 1],
      [56n, 79n, 0],
      [79n, 100n, 1],
    ]);
    expect(priceHistogram([5n, 5n], 12)).toEqual([{ lo: 5n, hi: 5n, count: 2 }]);
    expect(priceHistogram([], 12)).toEqual([]);
    expect(priceHistogram([1n, 2n, 3n], 12)).toHaveLength(3);
  });
  it('nice axis bounds and pixel scale', () => {
    expect([1n, 7n, 12n, 49n, 51n, 1000n].map(niceCeil)).toEqual([1n, 10n, 20n, 50n, 100n, 1000n]);
    expect(scale(50n, 100n, 200)).toBe(100);
    expect(scale(1n, 0n, 200)).toBe(0);
  });
});

describe('tx events', () => {
  const ev = (type: string, attrs: Record<string, unknown>): TxEvent => ({
    type,
    attributes: Object.entries(attrs).map(([key, v]) => ({ key, value: JSON.stringify(v) })),
  });
  it('reads minted ids, the created collection and withdrawn proceeds', () => {
    const events = [
      ev('degen.nftlaunch.v1.EventMinted', { collection: 'maw1c', ids: ['4', '5'], minter: 'm' }),
      ev('degen.nftlaunch.v1.EventMinted', { collection: 'maw1other', ids: ['1'] }),
      ev('degen.nftlaunch.v1.EventCollectionCreated', { collection: 'maw1c' }),
      ev('degen.nftlaunch.v1.EventProceedsWithdrawn', { amount: '975000' }),
    ];
    expect(mintedIds(events, 'maw1c')).toEqual(['4', '5']);
    expect(createdCollection(events)).toBe('maw1c');
    expect(withdrawnAmount(events)).toBe('975000');
    expect(
      mintedIds(
        [ev('degen.nftlaunch.v1.EventMinted', { collection: 'maw1c', ids: ['x'] })],
        'maw1c',
      ),
    ).toEqual([]);
  });
});

describe('chain clock', () => {
  it('uses the least-lagged sample as the offset', () => {
    resetClock();
    expect(clockOffset()).toBeNull();
    addClockSample(10_000, 12_000); // device 2 s ahead, plus lag
    addClockSample(11_000, 12_500);
    addClockSample(11_000, 99_999); // same block again: ignored
    expect(clockOffset()).toBe(-1500);
    expect(Math.abs(chainNow() - (Date.now() - 1500))).toBeLessThan(50);
    resetClock();
  });
});

describe('creator inputs', () => {
  it('royalty percent → bps', () => {
    expect(['0', '2.5', '10', '7.25', '10.01', '11', 'x', '1.234'].map(royaltyBps)).toEqual([
      0,
      250,
      1000,
      725,
      null,
      null,
      null,
      null,
    ]);
  });
  it('base URIs the chain accepts', () => {
    expect(baseUriIssue('https://media.x/collections/ab/')).toBeNull();
    expect(baseUriIssue('ipfs://bafy/')).toBeNull();
    expect(baseUriIssue('ipfs://bafy')).toBe('The folder URI must end with "/"');
    expect(baseUriIssue('http://media.x/')).toBe('Use an https:// or ipfs:// URI');
    expect(baseUriIssue('https://u:p@x/')).toBe('No credentials in the URI');
    expect(baseUriIssue(`https://x/${'a'.repeat(520)}/`)).toBe('At most 512 bytes');
  });
  it('expiry from the chain clock', () => {
    expect(expiryFrom('1d', 1000)).toBe(1000 + 86_400_000);
    expect(expiryFrom('none', 1000)).toBeUndefined();
  });
  it('phases go on chain with roots, and the allowlists to publish are unique', () => {
    const list = ['maw1a', 'maw1b'];
    const drafts = [
      { name: ' AL ', start: 1, end: 2, price: '1.5', perWalletLimit: 2, allowlist: list },
      { name: 'AL2', start: 2, end: 3, price: '0', perWalletLimit: 0, allowlist: [...list] },
      { name: 'Public', start: 3, end: null, price: '2', perWalletLimit: 0, allowlist: [] },
    ];
    const phases = phasesForChain(drafts);
    expect(phases[0]).toMatchObject({ name: 'AL', price: 1_500_000n, end: 2 });
    expect(phases[0]?.merkleRoot).toMatch(/^[0-9a-f]{64}$/);
    expect(phases[2]).toMatchObject({ end: undefined, merkleRoot: undefined, price: 2_000_000n });
    expect(allowlistsToPublish(drafts)).toEqual([{ addresses: list }]);
    expect(missingRoots(phases, [])).toHaveLength(2);
    expect(missingRoots(phases, [{ root: phases[0]?.merkleRoot as string }])).toEqual([]);
    expect(() => phasesForChain([{ ...drafts[2]!, price: 'x' }] as never)).toThrow('invalid price');
  });
});
