import { describe, expect, it } from 'vitest';
import { encryptSecret } from '@degen/sdk/crypto';
import { CryptoError } from '@degen/sdk/core';
import { changeVaultPassword, createVault, unlockVault, type StoredVaultV1 } from '../src/vault.ts';
import { ALICE, BOB, FAST_KDF, PASSWORD, REFERENCE } from './helpers.ts';
import fixture from './fixtures/degend-keys.json' with { type: 'json' };

const aliceAt = (i: number) =>
  fixture.cases.find((c) => c.name === 'alice' && c.index === i)?.address;

describe('vault', () => {
  it('encrypts with PBKDF2-SHA256 600k + AES-256-GCM by default and round-trips', async () => {
    const { record } = await createVault({
      password: PASSWORD,
      secret: { kind: 'mnemonic', mnemonic: ALICE },
    });
    expect(record.version).toBe(2);
    expect(record.envelope.alg).toBe('AES-256-GCM');
    expect(record.envelope.kdf).toEqual({ name: 'PBKDF2-SHA256', iterations: 600_000 });
    expect(record.accounts[0]?.address).toBe(aliceAt(0));
    const json = JSON.stringify(record);
    for (const w of ALICE.split(' ').slice(0, 6)) expect(json).not.toContain(` ${w} `);
    expect(json).not.toContain(ALICE);
    const unlocked = await unlockVault(record, PASSWORD);
    expect(unlocked.changed).toBe(false);
    expect(unlocked.secrets.keyrings[0]).toMatchObject({ kind: 'mnemonic', mnemonic: ALICE });
  });

  it('rejects a wrong password with DECRYPT_FAILED', async () => {
    const { record } = await createVault({
      password: PASSWORD,
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      kdf: FAST_KDF,
    });
    const err = await unlockVault(record, 'wrong password!').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CryptoError);
    expect((err as CryptoError).code).toBe('DECRYPT_FAILED');
  });

  it('refuses passwords shorter than 8 characters', async () => {
    await expect(
      createVault({
        password: 'short',
        secret: { kind: 'mnemonic', mnemonic: ALICE },
        kdf: FAST_KDF,
      }),
    ).rejects.toThrow(/at least 8/);
  });

  it('repairs tampered public metadata from the secrets on unlock', async () => {
    const { record } = await createVault({
      password: PASSWORD,
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      kdf: FAST_KDF,
    });
    const evil = fixture.cases.find((c) => c.name === 'bob' && c.index === 0)?.address as string;
    const tampered = { ...record, accounts: record.accounts.map((a) => ({ ...a, address: evil })) };
    const unlocked = await unlockVault(tampered, PASSWORD);
    expect(unlocked.changed).toBe(true);
    expect(unlocked.record.accounts[0]?.address).toBe(aliceAt(0));
  });

  it('migrates a version 1 vault (bare mnemonic envelope) to version 2', async () => {
    const v1: StoredVaultV1 = {
      version: 1,
      envelope: await encryptSecret(BOB, PASSWORD, FAST_KDF),
      accountCount: 3,
    };
    const unlocked = await unlockVault(v1, PASSWORD);
    expect(unlocked.changed).toBe(true);
    expect(unlocked.record.version).toBe(2);
    expect(unlocked.record.accounts.map((a) => a.address)).toEqual(
      [0, 1, 2].map((i) => fixture.cases.find((c) => c.name === 'bob' && c.index === i)?.address),
    );
    const again = await unlockVault(unlocked.record, PASSWORD);
    expect(again.secrets.keyrings[0]).toMatchObject({ kind: 'mnemonic', mnemonic: BOB });
    await expect(unlockVault(v1, 'not the password')).rejects.toThrow(/Wrong password/);
  });

  it('rejects an unsupported version', async () => {
    const { record } = await createVault({
      password: PASSWORD,
      secret: { kind: 'mnemonic', mnemonic: REFERENCE },
      kdf: FAST_KDF,
    });
    await expect(unlockVault({ ...record, version: 3 } as never, PASSWORD)).rejects.toThrow(
      /Unsupported/,
    );
  });

  it('changes the password', async () => {
    const { record } = await createVault({
      password: PASSWORD,
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      kdf: FAST_KDF,
    });
    const next = await changeVaultPassword(record, PASSWORD, 'a brand new passphrase', FAST_KDF);
    await expect(unlockVault(next, PASSWORD)).rejects.toThrow();
    const u = await unlockVault(next, 'a brand new passphrase');
    expect(u.record.accounts[0]?.address).toBe(aliceAt(0));
  });
});
