// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildTree, toEmojiAddress, verify } from '@degen/sdk';
import { describe, expect, it } from 'vitest';
import { allowlistRoot, checkAllowlist, parseAllowlistCsv } from '../src/lib/allowlist';

interface Vector {
  addresses: string[];
  rootHex: string;
  proofs: Record<string, string[]>;
}

const vectors = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../packages/config/vectors/merkle.json', import.meta.url)),
    'utf8',
  ),
) as Vector[];

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('allowlist roots and proofs (merkle.json, 01 §10)', () => {
  it('matches every vector root and proof bit for bit', () => {
    expect(vectors.length).toBeGreaterThan(1);
    for (const v of vectors) {
      expect(allowlistRoot(v.addresses)).toBe(v.rootHex);
      for (const [addr, proof] of Object.entries(v.proofs)) {
        const r = checkAllowlist(v.addresses, v.rootHex, addr);
        expect(r.status).toBe('listed');
        if (r.status === 'listed') expect(r.proof.map(hex)).toEqual(proof);
      }
    }
  });

  it('the root does not depend on the order or duplicates of the list', () => {
    const v = vectors[vectors.length - 1] as Vector;
    const shuffled = [...v.addresses].reverse().concat(v.addresses[0] as string);
    expect(allowlistRoot(parseAllowlistCsv(shuffled.join('\n')).addresses)).toBe(v.rootHex);
  });

  it('refuses a list whose root is not the chain root, and an unlisted wallet', () => {
    const v = vectors[1] as Vector;
    const other = vectors[0] as Vector;
    const bad = checkAllowlist(v.addresses.slice(1), v.rootHex, v.addresses[0] as string);
    expect(bad.status).toBe('root-mismatch');
    const out = checkAllowlist(v.addresses, v.rootHex, other.addresses[0] as string);
    expect(out).toEqual({ status: 'not-listed' });
    // bytes root works as well as hex
    const tree = buildTree(v.addresses);
    const ok = checkAllowlist(v.addresses, tree.root, v.addresses[2] as string);
    expect(ok.status === 'listed' && verify(tree.root, v.addresses[2] as string, ok.proof)).toBe(
      true,
    );
  });

  it('parses CSV with an address column, comments, junk and duplicates', () => {
    const [a, b] = (vectors[1] as Vector).addresses as [string, string];
    const csv = [
      '﻿name,address,note',
      `"alice",${a},hi`,
      '# comment',
      '',
      `bob,${b},`,
      `again,${a},dup`,
      'mallory,maw1notanaddress,x',
      'eve,cosmos1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq,y',
    ].join('\r\n');
    const r = parseAllowlistCsv(csv);
    expect(r.addresses).toEqual([a, b].sort());
    expect(r.duplicates).toBe(1);
    expect(r.invalid.map((x) => x.line)).toEqual([7, 8]);
  });

  it('takes one address per line without a header', () => {
    const v = vectors[1] as Vector;
    expect(parseAllowlistCsv(v.addresses.join('\n')).addresses).toEqual([...v.addresses].sort());
  });

  it('takes emoji addresses and upper-case maw1, stored canonical so the root does not change', () => {
    const v = vectors[1] as Vector;
    const [a, b, c] = v.addresses as [string, string, string];
    const csv = ['address', toEmojiAddress(a), b.toUpperCase(), c, toEmojiAddress(c)].join('\n');
    const r = parseAllowlistCsv(csv);
    expect(r.addresses).toEqual([a, b, c].sort());
    expect(r.duplicates).toBe(1);
    expect(r.invalid).toEqual([]);
    const rest = v.addresses.slice(3).map((x, i) => (i % 2 ? x : toEmojiAddress(x)));
    const all = parseAllowlistCsv([toEmojiAddress(a), b, c, ...rest].join('\n'));
    expect(allowlistRoot(all.addresses)).toBe(v.rootHex);
  });

  it('finds the emoji cell in a CSV row without a header', () => {
    const [a] = (vectors[1] as Vector).addresses as [string];
    const r = parseAllowlistCsv(`alice,${toEmojiAddress(a)},note`);
    expect(r.addresses).toEqual([a]);
  });
});
