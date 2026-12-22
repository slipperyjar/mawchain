import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_URLS } from '@degen/config';
import {
  addressKind,
  assertAddress,
  buildMemo,
  buildTree,
  cleanText,
  createLinks,
  formatAmount,
  formatChange,
  formatCompact,
  formatName,
  formatPct,
  formatPrice,
  fromBase,
  hasUnsafeChars,
  humanize,
  isValidName,
  looksLikeName,
  MODULE_ACCOUNT_NAMES,
  moduleAccountName,
  moduleAddress,
  normalizeName,
  NameService,
  parseChainError,
  parseMemo,
  parseRecipient,
  proof,
  proofHex,
  shorten,
  stripUnsafe,
  toBase,
  verify,
  CHAIN_ERRORS_FOR_TEST,
} from './unit-imports.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const ALICE = 'maw1cz5y326xrw6d4r4vuyduf47ujvccv92x5ge9ks';
const BOB = 'maw1n9anqmzv0pmr2csv3gjwdajcmtsunupmjcvywd';

describe('amount formatting (03 §6)', () => {
  it('converts display ↔ base units with BigInt only', () => {
    expect(toBase('1.5', 6)).toBe('1500000');
    expect(toBase('0.000001', 6)).toBe('1');
    expect(() => toBase('0.0000001', 6)).toThrow();
    expect(toBase('0.0000019', 6, { truncate: true })).toBe('1');
    expect(fromBase('1500000', 6)).toBe('1.5');
    expect(fromBase(123456789012345678901234567890n, 18)).toBe('123456789012.34567890123456789');
  });

  it('prints subscript zeros for tiny prices, compact K/M/B and signed changes', () => {
    expect(formatPrice('0.000004231')).toBe('0.0₅4231');
    expect(formatPrice('1234.5')).toBe('1,234.50');
    expect(formatCompact('1234')).toBe('1.23K');
    expect(formatCompact('2500000000')).toBe('2.5B');
    expect(formatAmount('123456789012', 6)).toBe('123,456.78');
    expect(formatPct('12.345')).toBe('12.3%');
    expect(formatChange('-3.2')).toEqual({ text: '−3.2%', dir: 'down' });
    expect(formatChange('12.44').dir).toBe('up');
  });
});

describe('addresses', () => {
  it('shortens like 03 §6 and tells accounts from TAs', () => {
    expect(shorten(ALICE)).toBe('maw1cz5y…e9ks');
    expect(addressKind(ALICE)).toBe('account');
    expect(addressKind('maw1xyz')).toBeNull();
    expect(() => assertAddress('cosmos1cz5y326xrw6d4r4vuyduf47ujvccv92xkjl0vu')).toThrow();
  });
});

describe('module accounts (01 §2.5)', () => {
  it('derives the addresses x/auth uses (sha256(name)[:20])', () => {
    // Values from authtypes.NewModuleAddress with the maw prefix.
    expect(moduleAddress('bridge')).toBe('maw1zlefkpe3g0vvm9a4h0jf9000lmqutlh9ntkm6v');
    expect(moduleAddress('treasury')).toBe('maw1vmafl8f3s6uuzwnxkqz0eza47v6ecn0tpuf54f');
    expect(moduleAddress('fee_collector')).toBe('maw17xpfvakm2amg962yls6f84z3kell8c5lc9fvp2');
    expect(moduleAccountName('maw1sk06e3dyexuq4shw77y3dsv480xv42mqsfdlwt')).toBe('burn');
    expect(moduleAccountName('MAW1SK06E3DYEXUQ4SHW77Y3DSV480XV42MQSFDLWT')).toBe('burn');
    expect(moduleAccountName(ALICE)).toBeNull();
    expect(moduleAccountName('not an address')).toBeNull();
  });

  it('covers every protocol account of the spec table', () => {
    const spec = readFileSync(join(repo, 'docs/knowledge/01-chain-spec.md'), 'utf8');
    const section = spec.slice(spec.indexOf('### §2.5'));
    const table = section.slice(0, section.indexOf('\n#', 5));
    const names = table
      .split('\n')
      .filter((l) => l.startsWith('| `'))
      .flatMap((l) => [...(l.split('|')[1] ?? '').matchAll(/`([a-z_]+)`/g)].map((m) => m[1]));
    expect(names).toContain('nftmarket');
    expect(names.length).toBeGreaterThan(8);
    for (const n of names) expect(MODULE_ACCOUNT_NAMES).toContain(n);
  });
});

describe('untrusted text', () => {
  it('strips control, bidi and zero-width characters and clips by code points', () => {
    const evil = 'PE\u202ePE\u200b\u0007\u2066x';
    expect(hasUnsafeChars(evil)).toBe(true);
    expect(cleanText(evil)).toBe('PEPEx');
    expect(cleanText('  a\n\tb  ')).toBe('a b');
    expect(cleanText('🐸🐸🐸', 2)).toBe('🐸…');
    expect(stripUnsafe('a\u202eb', '?')).toBe('a?b');
    expect(hasUnsafeChars('plain text')).toBe(false);
  });
});

describe('memo (02 §1.6)', () => {
  it('builds and parses the app tag with extras and user text', () => {
    const memo = buildMemo({ app: 'screener', extras: { boost: 'abc' }, user: ' hi\u202e there ' });
    expect(memo).toBe('degen:app=screener;v=1;boost=abc | hi there');
    expect(parseMemo(memo)).toEqual({
      app: 'screener',
      version: 1,
      extras: { boost: 'abc' },
      user: 'hi there',
    });
    expect(parseMemo('just text')).toEqual({
      app: null,
      version: null,
      extras: {},
      user: 'just text',
    });
    expect(parseMemo('degen:app=evil;v=1')).toMatchObject({ app: null });
    expect(() => buildMemo({ app: 'nope' as 'pump' })).toThrow();
    expect(() => buildMemo({ app: 'pump', extras: { 'bad key': 'x' } })).toThrow();
    expect(() => buildMemo({ app: 'pump', user: 'x'.repeat(300) })).toThrow(/256/);
  });
});

describe('links (02 §8)', () => {
  it('builds canonical URLs from config for every env', () => {
    const ta = 'maw1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0slj6q7r';
    const local = createLinks('local');
    expect(local.token(ta)).toEqual({
      pump: `${APP_URLS.local.pump}/t/${ta}`,
      trade: `${APP_URLS.local.trade}/t/${ta}`,
      screener: `${APP_URLS.local.screener}/t/${ta}`,
      swap: `${APP_URLS.local.swap}/?in=udegen&out=t%2F${ta}`,
      scan: `${APP_URLS.local.scan}/token/${ta}`,
    });
    const testnet = createLinks('testnet');
    expect(testnet.tx('ABC')).toBe(`${APP_URLS.testnet.scan}/tx/ABC`);
    expect(testnet.wallet.send({ to: ALICE, denom: 'udegen', amount: '1.5' })).toBe(
      `${APP_URLS.testnet.wallet}/send?to=${ALICE}&denom=udegen&amount=1.5`,
    );
    expect(testnet.names('anon')).toBe(`${APP_URLS.testnet.names}/anon`);
    expect(testnet.nft.item('c', 'a/b')).toBe(`${APP_URLS.testnet.nft}/c/c/a%2Fb`);
  });
});

describe('merkle (01 §10)', () => {
  it('proves members, refuses outsiders, and exposes hex proofs', () => {
    const tree = buildTree([ALICE, BOB]);
    const p = proof(tree, ALICE)!;
    expect(verify(tree.root, ALICE, p)).toBe(true);
    expect(verify(tree.root, BOB, p)).toBe(false);
    expect(proof(tree, 'maw1notmember')).toBeNull();
    expect(proofHex(tree, BOB)?.every((h) => /^[0-9a-f]{64}$/.test(h))).toBe(true);
  });
});

describe('names', () => {
  it('validates and normalizes like x/names', () => {
    expect(normalizeName(' Anon.DEGEN ')).toBe('anon');
    expect(isValidName('ab')).toBe(false);
    expect(isValidName('a'.repeat(21))).toBe(false);
    expect(isValidName('-ab')).toBe(false);
    expect(isValidName('ab--c')).toBe(false);
    expect(isValidName('a-b')).toBe(true);
    expect(formatName('anon')).toBe('anon.degen');
    expect(looksLikeName('anon.degen')).toBe(true);
    expect(looksLikeName(ALICE)).toBe(false);
  });

  it('caches hits for 60 s, misses for 10 s, and de-duplicates in-flight lookups', async () => {
    let now = 0;
    let calls = 0;
    const svc = new NameService(
      {
        resolve: async (n) => {
          calls++;
          return n === 'anon' ? ALICE : null;
        },
        reverse: async () => 'anon',
      },
      { now: () => now },
    );
    await Promise.all([svc.resolve('anon'), svc.resolve('ANON.degen')]);
    expect(calls).toBe(1);
    now = 59_000;
    await svc.resolve('anon');
    expect(calls).toBe(1);
    now = 61_000;
    await svc.resolve('anon');
    expect(calls).toBe(2);
    expect(await svc.resolve('ghost')).toBeNull();
    now += 5_000;
    await svc.resolve('ghost');
    expect(calls).toBe(3);
    now += 6_000;
    await svc.resolve('ghost');
    expect(calls).toBe(4);
    expect(await svc.resolve('!!')).toBeNull();
    expect(await parseRecipient(BOB, svc)).toMatchObject({ address: BOB });
    await expect(parseRecipient('ghost.degen', svc)).rejects.toThrow();
  });
});

describe('chain errors (02 §10)', () => {
  it('generated CHAIN_ERRORS match chain/x/*/types/errors.go', () => {
    const re = /(Err\w+)\s*=\s*errors\.Register\(ModuleName,\s*(\d+),\s*"((?:[^"\\]|\\.)*)"\)/g;
    for (const module of readdirSync(join(repo, 'chain/x'))) {
      let src: string;
      try {
        src = readFileSync(join(repo, 'chain/x', module, 'types/errors.go'), 'utf8');
      } catch {
        continue;
      }
      for (const m of src.matchAll(re)) {
        expect(CHAIN_ERRORS_FOR_TEST[module]?.[Number(m[2])]).toEqual([
          m[1],
          JSON.parse(`"${m[3]}"`),
        ]);
      }
    }
  });

  it('humanizes every mandatory mapping of 02 §10 with the exact texts', () => {
    const doc = readFileSync(join(repo, 'docs/knowledge/02-interfaces.md'), 'utf8');
    const section = doc.slice(doc.indexOf('## §10.'), doc.indexOf('## §11.'));
    const rows = section.split('\n').filter((l) => /^\| `/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(30);
    for (const row of rows) {
      const [keys = '', title = '', hint = ''] = row
        .split('|')
        .slice(1)
        .map((c) => c.trim());
      const expectedHint = hint === '—' ? '' : hint.replace(/ \(.*\)$/, '');
      for (const key of keys.match(/`[^`]+`/g) ?? []) {
        const [codespace, name] = key.slice(1, -1).split(':') as [string, string];
        const code =
          codespace === 'sdk'
            ? Number(
                Object.entries({
                  5: 'insufficient funds',
                  11: 'out of gas',
                  32: 'account sequence mismatch',
                }).find(([, n]) => n === name)?.[0],
              )
            : Number(
                Object.entries(CHAIN_ERRORS_FOR_TEST[codespace] ?? {}).find(
                  ([, [n]]) => n === name,
                )?.[0],
              );
        if (Number.isNaN(code)) {
          // Module not built yet (x/bridge, P14): matched by name in the raw log.
          expect(
            humanize(
              codespace,
              999,
              `failed: ${name
                .replace(/^Err/, '')
                .replace(/([a-z])([A-Z])/g, '$1 $2')
                .toLowerCase()}`,
            ),
          ).toMatchObject({ title, hint: expectedHint });
          continue;
        }
        expect(humanize(codespace, code), key).toMatchObject({ title, hint: expectedHint });
      }
    }
  });

  it('finds the module error inside a simulate message without codespace', () => {
    expect(
      parseChainError('failed to execute message; message index: 0: curve not found', [
        'launchpad',
      ]),
    ).toEqual({ codespace: 'launchpad', code: 4 });
    expect(parseChainError('account sequence mismatch, expected 7, got 6')).toEqual({
      codespace: 'sdk',
      code: 32,
    });
    expect(parseChainError('something unknown')).toBeNull();
    expect(humanize('weird', 77, 'boom\u202e')).toEqual({
      title: 'Transaction failed',
      hint: 'boom',
      name: null,
    });
  });

  it('generated schema and errors are fresh (pnpm codegen was run)', () => {
    const out = execFileSync(
      join(here, '../node_modules/.bin/tsx'),
      [join(here, '../scripts/gen-schema.ts'), '--check'],
      { encoding: 'utf8' },
    );
    expect(out).toContain('up to date');
  }, 60_000);
});
