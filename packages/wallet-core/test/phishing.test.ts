import { describe, expect, it } from 'vitest';
import { APP_URLS, BRAND } from '@degen/config';
import { checkOrigin, isOfficialOrigin, parseBlocklist, officialHosts } from '../src/phishing.ts';
import { levenshtein } from '../src/levenshtein.ts';

const D = BRAND.domain;

describe('origin checks (P08 §1)', () => {
  it('marks the domain, its subdomains and local app ports as official', () => {
    expect(isOfficialOrigin(`https://${D}`)).toBe(true);
    expect(isOfficialOrigin(`https://swap.${D}`)).toBe(true);
    expect(isOfficialOrigin(`https://pump.devnet.${D}`)).toBe(true);
    expect(isOfficialOrigin(APP_URLS.local.pump)).toBe(true);
    expect(isOfficialOrigin(`http://swap.${D}`)).toBe(false);
    expect(isOfficialOrigin(`https://swap.${D}:8443`)).toBe(false);
    expect(isOfficialOrigin('http://localhost:5173')).toBe(false);
    expect(checkOrigin(`https://swap.${D}`).level).toBe('official');
    expect(officialHosts()).toContain(`wallet.${D}`);
  });

  it('flags punycode and Levenshtein ≤ 2 look-alikes', () => {
    const typo = D.replace(/^(.)(.)/, '$2$1'); // swap the first two letters
    expect(levenshtein(typo, D)).toBeLessThanOrEqual(2);
    expect(checkOrigin(`https://${typo}`).level).toBe('suspicious');
    expect(checkOrigin(`https://swap.${typo}`).level).toBe('suspicious');
    expect(checkOrigin('https://xn--dgen-9ra.example').reasons[0]).toMatch(/punycode/);
    expect(checkOrigin(`https://swap.${D}.evil.io`).reasons[0]).toMatch(
      /belongs to another domain/,
    );
    expect(checkOrigin('https://totally-unrelated.org').level).toBe('unknown');
    expect(checkOrigin('http://plain.example.org').reasons).toContain(
      'The connection is not encrypted (http)',
    );
  });

  it('blocks blocklisted hosts and their subdomains', () => {
    const list = parseBlocklist({ hosts: ['evil.io', '*.drainer.xyz', 'not a host', 42] }, 1);
    expect(list.hosts).toEqual(['evil.io', 'drainer.xyz']);
    expect(checkOrigin('https://evil.io', list).level).toBe('blocked');
    expect(checkOrigin('https://app.drainer.xyz', list).level).toBe('blocked');
    expect(checkOrigin('https://notevil.io', list).level).not.toBe('blocked');
    expect(() => parseBlocklist({ nope: true })).toThrow();
  });
});
