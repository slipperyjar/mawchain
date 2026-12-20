import { describe, expect, it } from 'vitest';
import { makeSignDoc, serializeSignDoc } from '@cosmjs/amino';
import { BRAND } from '@degen/config';
import {
  adr036SignBytes,
  buildSignInMessage,
  checkSignInMessage,
  parseSignInMessage,
  signAdr036,
  verifyAdr036,
} from '../src/auth.ts';
import { fromHex, toBase64, toHex, utf8Encode } from '../src/bytes.ts';
import { generateAdr036Vectors, type Adr036Vector } from '../scripts/gen-adr036.ts';
import { vector } from './helpers.ts';

const vectors = vector<Adr036Vector[]>('adr036.json');

describe('ADR-036 vectors (packages/config/vectors/adr036.json)', () => {
  it('is up to date with the generator', () => {
    expect(generateAdr036Vectors()).toEqual(vectors);
    expect(vectors.length).toBeGreaterThanOrEqual(4);
  });

  it.each(vectors.map((v) => [v.name, v] as const))(
    '%s: sign bytes, signature and verification',
    (_name, v) => {
      expect(toHex(adr036SignBytes(v.address, v.message))).toBe(v.signBytesHex);
      expect(signAdr036(fromHex(v.privKeyHex), v.address, v.message)).toBe(v.signatureBase64);
      expect(
        verifyAdr036({
          address: v.address,
          pubKey: v.pubKey,
          signatureBase64: v.signatureBase64,
          data: v.message,
        }),
      ).toBe(true);
    },
  );

  it('sign bytes are exactly the CosmJS / Keplr ADR-036 amino doc', () => {
    for (const v of vectors) {
      const doc = makeSignDoc(
        [
          {
            type: 'sign/MsgSignData',
            value: { signer: v.address, data: toBase64(utf8Encode(v.message)) },
          },
        ],
        { gas: '0', amount: [] },
        '',
        '',
        0,
        0,
      );
      expect(toHex(serializeSignDoc(doc))).toBe(v.signBytesHex);
    }
  });

  it('rejects tampered data, foreign keys, malformed and high-S signatures', () => {
    const [v0, v1] = vectors as [Adr036Vector, Adr036Vector];
    const ok = {
      address: v0.address,
      pubKey: v0.pubKey,
      signatureBase64: v0.signatureBase64,
      data: v0.message,
    };
    expect(verifyAdr036({ ...ok, data: `${v0.message} ` })).toBe(false);
    expect(verifyAdr036({ ...ok, pubKey: v1.pubKey })).toBe(false);
    expect(verifyAdr036({ ...ok, address: v1.address })).toBe(false);
    expect(verifyAdr036({ ...ok, signatureBase64: 'AAAA' })).toBe(false);
    expect(verifyAdr036({ ...ok, signatureBase64: '!!not base64!!' })).toBe(false);
    // s' = n - s is a valid but malleable signature: the SDK verifier (like Cosmos) refuses it.
    const sig = Buffer.from(v0.signatureBase64, 'base64');
    const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const s = BigInt(`0x${sig.subarray(32).toString('hex')}`);
    const high = Buffer.concat([
      sig.subarray(0, 32),
      Buffer.from((n - s).toString(16).padStart(64, '0'), 'hex'),
    ]);
    expect(verifyAdr036({ ...ok, signatureBase64: high.toString('base64') })).toBe(false);
  });
});

describe('sign-in message (02 §6)', () => {
  const address = vectors[0]!.address;
  const now = Date.parse('2026-12-01T12:00:00Z');
  const message = buildSignInMessage({
    host: 'pump.degen.example',
    address,
    nonce: 'abcDEF123_-x',
    issued: new Date(now).toISOString(),
  });

  it('follows the strict 5-line template with the brand from config', () => {
    expect(message.split('\n')).toEqual([
      `Sign in to ${BRAND.name}`,
      'Domain: pump.degen.example',
      `Address: ${address}`,
      'Nonce: abcDEF123_-x',
      'Issued: 2026-12-01T12:00:00.000Z',
    ]);
    expect(parseSignInMessage(message)).toMatchObject({
      brand: BRAND.name,
      host: 'pump.degen.example',
      address,
      nonce: 'abcDEF123_-x',
    });
  });

  it('parses nothing but the template', () => {
    expect(parseSignInMessage(`${message}\nextra`)).toBeNull();
    expect(parseSignInMessage(message.replace('Domain:', 'Host:'))).toBeNull();
    expect(parseSignInMessage(message.replace(address, 'maw1xyz'))).toBeNull();
    expect(parseSignInMessage(message.replace('abcDEF123_-x', 'short'))).toBeNull();
    expect(
      parseSignInMessage(message.replace('pump.degen.example', 'evil.example/path')),
    ).toBeNull();
  });

  it('checks brand, host, address, nonce and age before the wallet signs', () => {
    const ok = { address, host: 'pump.degen.example', nonce: 'abcDEF123_-x', now: now + 60_000 };
    expect(checkSignInMessage(message, ok).nonce).toBe('abcDEF123_-x');
    expect(() => checkSignInMessage(message, { ...ok, host: 'trade.degen.example' })).toThrow(
      /is for pump/,
    );
    expect(() => checkSignInMessage(message, { ...ok, address: vectors[1]!.address })).toThrow(
      /another address/,
    );
    expect(() => checkSignInMessage(message, { ...ok, nonce: 'otherNonce1' })).toThrow(/nonce/);
    expect(() => checkSignInMessage(message, { ...ok, now: now + 6 * 60_000 })).toThrow(/expired/);
    expect(() => checkSignInMessage(message.replace(BRAND.name, 'Other Chain'), ok)).toThrow(
      /another network/,
    );
  });
});
