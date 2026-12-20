/**
 * Generates packages/config/vectors/adr036.json (02 §9): ADR-036 sign-in signatures made by the SDK,
 * checked by the API verifier (P06) and by the SDK test (test/auth.test.ts).
 *
 * The keys are TEST ONLY: sha256 of a public label. They hold nothing and must never be funded.
 * Output is deterministic (RFC 6979 nonces), so re-running without changes rewrites the same bytes.
 *
 *   pnpm --filter @degen/sdk vectors:adr036          # rewrite the file
 *   pnpm --filter @degen/sdk vectors:adr036 --check  # fail if the file is stale
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { APP_URLS, BRAND } from '@degen/config';
import { pubkeyToAddress } from '../src/address.ts';
import { adr036SignBytes, buildSignInMessage, signAdr036, verifyAdr036 } from '../src/auth.ts';
import { toBase64, toHex, utf8Encode } from '../src/bytes.ts';

export interface Adr036Vector {
  name: string;
  message: string;
  privKeyHex: string;
  pubKey: string;
  address: string;
  signBytesHex: string;
  signatureBase64: string;
}

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../../config/vectors/adr036.json');

function testKey(i: number): Uint8Array {
  return sha256(utf8Encode(`degen-adr036-test-key-${i} TEST ONLY`));
}

function hostOf(url: string): string {
  return new URL(url).host;
}

export function generateAdr036Vectors(): Adr036Vector[] {
  const inputs: Array<{ name: string; key: number; message: (address: string) => string }> = [
    {
      name: 'sign-in on localhost',
      key: 0,
      message: (address) =>
        buildSignInMessage({
          host: hostOf(APP_URLS.local.pump),
          address,
          nonce: 'n0nceLocal0001',
          issued: '2026-12-01T12:00:00Z',
        }),
    },
    {
      name: 'sign-in on the testnet domain, millisecond timestamp',
      key: 1,
      message: (address) =>
        buildSignInMessage({
          host: hostOf(APP_URLS.testnet.trade),
          address,
          nonce: 'Zx9_Q-4kLm2Pq7Rt',
          issued: '2026-12-01T12:00:00.123Z',
        }),
    },
    {
      name: 'sign-in with a 128-character nonce',
      key: 2,
      message: (address) =>
        buildSignInMessage({
          host: hostOf(APP_URLS.testnet.hub),
          address,
          nonce: 'aB3_-'.repeat(25) + 'xyz',
          issued: '2026-12-31T23:59:59Z',
        }),
    },
    {
      name: 'arbitrary UTF-8 data (non-ASCII, JSON-sensitive characters)',
      key: 0,
      message: () => `gm from ${BRAND.short} ☕ <tag> & "quotes"\nline 2`,
    },
  ];
  return inputs.map(({ name, key, message }) => {
    const priv = testKey(key);
    const pub = secp256k1.getPublicKey(priv, true);
    const address = pubkeyToAddress(pub);
    const text = message(address);
    const signatureBase64 = signAdr036(priv, address, text);
    const pubKey = toBase64(pub);
    if (!verifyAdr036({ address, pubKey, signatureBase64, data: text }))
      throw new Error(`self-check failed: ${name}`);
    return {
      name,
      message: text,
      privKeyHex: toHex(priv),
      pubKey,
      address,
      signBytesHex: toHex(adr036SignBytes(address, text)),
      signatureBase64,
    };
  });
}

const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const json = `${JSON.stringify(generateAdr036Vectors(), null, 2)}\n`;
  if (process.argv.includes('--check')) {
    const current = readFileSync(OUT, 'utf8');
    if (current !== json) {
      console.error('adr036.json is stale: run pnpm --filter @degen/sdk vectors:adr036');
      process.exit(1);
    }
    console.log('adr036.json is up to date');
  } else {
    writeFileSync(OUT, json);
    console.log(`wrote ${OUT}`);
  }
}
