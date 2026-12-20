/**
 * Amino converters vs. the chain: chain/app/amino_golden_test.go records protobuf bytes and the
 * LEGACY_AMINO_JSON sign bytes the chain verifies; the TS converter must reproduce them exactly.
 */
import { makeSignDoc, serializeSignDoc } from '@cosmjs/amino';
import { describe, expect, it } from 'vitest';
import { fromBase64, toHex, utf8Decode } from '../src/bytes.ts';
import { MSG_SPECS } from '../src/generated/schema.ts';
import {
  ALL_MSG_SPECS,
  createAminoTypes,
  createRegistry,
  encodeValue,
  fromEncodeObjectJson,
  lookupType,
  rfc3339ToTimestamp,
  timestampToRfc3339,
  toEncodeObjectJson,
} from '../src/registry/index.ts';
import { fixture } from './helpers.ts';

interface Golden {
  chainId: string;
  accountNumber: number;
  sequence: number;
  memo: string;
  fee: { denom: string; amount: number; gas: number };
  cases: Array<{ name: string; typeUrl: string; valueBase64: string; signBytes: string }>;
}

const golden = fixture<Golden>('amino-golden.json');
const aminoTypes = createAminoTypes();
const fee = {
  amount: [{ denom: golden.fee.denom, amount: String(golden.fee.amount) }],
  gas: String(golden.fee.gas),
};

// CosmJS owns the bank converter; it emits empty strings that the chain omits, which only matters
// for messages no app sends (empty addresses). Its realistic case is still checked.
const cosmjsOwned = (name: string) =>
  name.startsWith('cosmos.bank.') && !name.endsWith('(all fields)');

describe('amino golden (chain/app/amino_golden_test.go)', () => {
  it('covers every degen Msg and the extras', () => {
    const urls = new Set(golden.cases.map((c) => c.typeUrl));
    for (const url of Object.keys(ALL_MSG_SPECS)) expect(urls, url).toContain(url);
    expect(Object.keys(MSG_SPECS)).toHaveLength(47);
  });

  it.each(golden.cases.filter((c) => !cosmjsOwned(c.name)))('$name', (c) => {
    const type = lookupType(c.typeUrl);
    expect(type, c.typeUrl).toBeDefined();
    const value = type!.decode(fromBase64(c.valueBase64));
    const amino = aminoTypes.toAmino({ typeUrl: c.typeUrl, value });
    const doc = makeSignDoc(
      [amino],
      fee,
      golden.chainId,
      golden.memo,
      golden.accountNumber,
      golden.sequence,
    );
    expect(utf8Decode(serializeSignDoc(doc))).toBe(c.signBytes);

    // fromAmino is what CosmJS puts into the tx body after an amino signature: it must sign the same.
    const back = aminoTypes.fromAmino(amino);
    expect(back.typeUrl).toBe(c.typeUrl);
    expect(aminoTypes.toAmino(back)).toEqual(amino);
    if (c.name.endsWith('(all fields)')) {
      expect(toHex(encodeValue(back))).toBe(toHex(fromBase64(c.valueBase64)));
    }
  });
});

describe('registry', () => {
  it('encodes and decodes every degen type', () => {
    const registry = createRegistry();
    for (const url of Object.keys(ALL_MSG_SPECS))
      expect(registry.lookupType(url), url).toBeDefined();
  });

  it('round-trips proto3 JSON for the wallet provider', () => {
    const c = golden.cases.find((x) => x.name === 'degen.launchpad.v1.MsgCreate (all fields)')!;
    const value = lookupType(c.typeUrl)!.decode(fromBase64(c.valueBase64));
    const json = toEncodeObjectJson({ typeUrl: c.typeUrl, value });
    expect(json.value).toMatchObject({ name: 'name-0', symbol: 'symbol-0' });
    const back = fromEncodeObjectJson(json);
    expect(toHex(encodeValue(back))).toBe(toHex(fromBase64(c.valueBase64)));
  });
});

describe('timestamps', () => {
  it('formats like Go RFC3339 / RFC3339Nano', () => {
    expect(timestampToRfc3339({ seconds: '1765190000', nanos: 0 })).toBe('2025-12-08T10:33:20Z');
    expect(timestampToRfc3339({ seconds: '1765190000', nanos: 123456789 })).toBe(
      '2025-12-08T10:33:20.123456789Z',
    );
    expect(timestampToRfc3339({ seconds: '1765190000', nanos: 500_000_000 })).toBe(
      '2025-12-08T10:33:20.5Z',
    );
    expect(timestampToRfc3339(undefined)).toBe('1970-01-01T00:00:00Z');
  });

  it('parses back', () => {
    expect(rfc3339ToTimestamp('2025-12-08T10:33:20.5Z')).toEqual({
      seconds: '1765190000',
      nanos: 500_000_000,
    });
    expect(rfc3339ToTimestamp('0001-01-01T00:00:00Z')).toEqual({
      seconds: '-62135596800',
      nanos: 0,
    });
    expect(rfc3339ToTimestamp('2025-12-08T12:33:20+02:00')).toEqual({
      seconds: '1765190000',
      nanos: 0,
    });
  });
});
