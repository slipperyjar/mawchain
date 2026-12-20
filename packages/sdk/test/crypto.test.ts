import { describe, expect, it } from 'vitest';
import {
  changePassword,
  decryptSecret,
  decryptSecretText,
  encryptSecret,
  parseEnvelope,
} from '../src/crypto.ts';
import { CryptoError } from '../src/errors.ts';

// Low iteration counts keep the suite fast; production defaults are checked separately.
const FAST = { iterations: 100_000 } as const;
const MNEMONIC =
  'TEST ONLY abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('encryptSecret / decryptSecret', () => {
  it('round-trips text and bytes with PBKDF2-SHA256 + AES-256-GCM', async () => {
    const env = await encryptSecret(MNEMONIC, 'correct horse', FAST);
    expect(env).toMatchObject({
      v: 1,
      alg: 'AES-256-GCM',
      kdf: { name: 'PBKDF2-SHA256', iterations: 100_000 },
    });
    expect(JSON.stringify(env)).not.toContain('abandon');
    expect(await decryptSecretText(env, 'correct horse')).toBe(MNEMONIC);
    const key = new Uint8Array(32).map((_, i) => i);
    const env2 = await encryptSecret(key, 'pw', FAST);
    expect(Array.from(await decryptSecret(JSON.stringify(env2), 'pw'))).toEqual(Array.from(key));
    expect(Array.from(key)).toEqual(Array.from(new Uint8Array(32).map((_, i) => i))); // caller buffer untouched
  });

  it('defaults to 600 000 PBKDF2 iterations and fresh salt and IV every time', async () => {
    const a = await encryptSecret('x', 'pw');
    const b = await encryptSecret('x', 'pw');
    expect(a.kdf).toEqual({ name: 'PBKDF2-SHA256', iterations: 600_000 });
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it('supports scrypt', async () => {
    const env = await encryptSecret('secret', 'pw', {
      kdf: 'scrypt',
      scrypt: { N: 2 ** 14, r: 8, p: 1 },
    });
    expect(env.kdf).toEqual({ name: 'scrypt', N: 16384, r: 8, p: 1 });
    expect(await decryptSecretText(env, 'pw')).toBe('secret');
  });

  it('normalizes passwords (NFKC), so composed and decomposed forms match', async () => {
    const env = await encryptSecret('s', 'café', FAST);
    expect(await decryptSecretText(env, 'café')).toBe('s');
  });

  it('fails on a wrong password or any tampering, including a weakened KDF', async () => {
    const env = await encryptSecret('secret', 'pw', FAST);
    await expect(decryptSecret(env, 'PW')).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });
    const ct = Buffer.from(env.ct, 'base64');
    ct[0] = (ct[0] as number) ^ 1;
    await expect(decryptSecret({ ...env, ct: ct.toString('base64') }, 'pw')).rejects.toMatchObject({
      code: 'DECRYPT_FAILED',
    });
    // Same key would come out of fewer iterations only by accident: the header is authenticated anyway.
    await expect(
      decryptSecret({ ...env, kdf: { name: 'PBKDF2-SHA256', iterations: 100_001 } }, 'pw'),
    ).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });
  });

  it('refuses malformed envelopes and abusive KDF parameters before deriving anything', () => {
    expect(() => parseEnvelope('not json')).toThrow(CryptoError);
    expect(() => parseEnvelope({ v: 2 })).toThrow(/version/);
    const base = {
      v: 1,
      alg: 'AES-256-GCM',
      salt: Buffer.alloc(16).toString('base64'),
      iv: Buffer.alloc(12).toString('base64'),
      ct: Buffer.alloc(32).toString('base64'),
    };
    expect(() =>
      parseEnvelope({ ...base, kdf: { name: 'PBKDF2-SHA256', iterations: 1000 } }),
    ).toThrow(/iterations/);
    expect(() =>
      parseEnvelope({ ...base, kdf: { name: 'PBKDF2-SHA256', iterations: 1e9 } }),
    ).toThrow(/iterations/);
    expect(() =>
      parseEnvelope({ ...base, kdf: { name: 'scrypt', N: 2 ** 24, r: 8, p: 1 } }),
    ).toThrow(/N/);
    expect(() => parseEnvelope({ ...base, kdf: { name: 'scrypt', N: 3000, r: 8, p: 1 } })).toThrow(
      /power of two/,
    );
    expect(() => parseEnvelope({ ...base, kdf: { name: 'argon2' } })).toThrow(/Unsupported/);
    expect(() =>
      parseEnvelope({
        ...base,
        kdf: { name: 'PBKDF2-SHA256', iterations: 100_000 },
        iv: Buffer.alloc(8).toString('base64'),
      }),
    ).toThrow(/iv/);
  });

  it('re-encrypts under a new password', async () => {
    const env = await encryptSecret('secret', 'old', FAST);
    const next = await changePassword(env, 'old', 'new', FAST);
    expect(await decryptSecretText(next, 'new')).toBe('secret');
    await expect(decryptSecret(next, 'old')).rejects.toThrow(CryptoError);
    await expect(encryptSecret('x', '')).rejects.toMatchObject({ code: 'EMPTY_PASSWORD' });
  });
});
