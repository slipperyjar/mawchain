/**
 * The encrypted vault (P08 §1).
 *
 * Stored record (version 2):
 *
 *   { version: 2, envelope: SecretEnvelope, accounts: AccountMeta[], selectedId, createdAt }
 *
 * - `envelope` is `encryptSecret(JSON(VaultSecrets), password)` from `@degen/sdk/crypto`:
 *   AES-256-GCM, key from PBKDF2-SHA256 with 600 000 iterations (the header is bound as AAD);
 * - `accounts` holds only public metadata (address, public key, label, derivation index). It lets
 *   the locked screen greet the user; on every unlock the addresses are re-derived from the
 *   secrets and the metadata is corrected, so tampering with it cannot redirect funds.
 *
 * Version 1 is the pre-release single-phrase record `{ version: 1, envelope, accountCount }`
 * whose envelope encrypts the bare mnemonic text. `unlockVault` migrates it to version 2 transparently (re-encrypting with the
 * same password), so old vaults keep working.
 */
import {
  decryptSecret,
  encryptSecret,
  changePassword as reencrypt,
  parseEnvelope,
  type EncryptOptions,
  type SecretEnvelope,
} from '@degen/sdk/crypto';
import { CryptoError, utf8Decode, utf8Encode } from '@degen/sdk/core';
import { deriveAccount, newId, type KeyringSecret } from './keyring.ts';
import { normalizeMnemonic } from './mnemonic.ts';
import { MIN_PASSWORD_LENGTH } from './constants.ts';

export const VAULT_VERSION = 2;

export interface AccountMeta {
  id: string;
  keyringId: string;
  keyringKind: 'mnemonic' | 'privateKey';
  /** Derivation index for mnemonic keyrings; 0 for private keys. */
  index: number;
  name: string;
  address: string;
  pubKey: string;
  hidden: boolean;
  createdAt: number;
}

export interface VaultSecrets {
  v: 2;
  keyrings: KeyringSecret[];
}

export interface StoredVaultV2 {
  version: 2;
  envelope: SecretEnvelope;
  accounts: AccountMeta[];
  selectedId: string;
  createdAt: number;
}

export interface StoredVaultV1 {
  version: 1;
  envelope: SecretEnvelope;
  accountCount: number;
}

export type StoredVault = StoredVaultV1 | StoredVaultV2;

export interface UnlockedVault {
  record: StoredVaultV2;
  secrets: VaultSecrets;
  /** True when the record was migrated or repaired and must be written back. */
  changed: boolean;
}

export function assertPassword(password: string): void {
  if ([...password.normalize('NFKC')].length < MIN_PASSWORD_LENGTH) {
    throw new CryptoError('WEAK_PASSWORD', `Use at least ${MIN_PASSWORD_LENGTH} characters`);
  }
}

export function serializeSecrets(secrets: VaultSecrets): Uint8Array {
  return utf8Encode(JSON.stringify(secrets));
}

export function parseSecrets(bytes: Uint8Array): VaultSecrets {
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(bytes));
  } catch {
    throw new CryptoError('BAD_VAULT', 'The vault content is corrupted');
  }
  const s = parsed as Partial<VaultSecrets>;
  if (s.v !== 2 || !Array.isArray(s.keyrings)) {
    throw new CryptoError('BAD_VAULT', 'The vault content is corrupted');
  }
  for (const k of s.keyrings) {
    const ok =
      typeof k?.id === 'string' &&
      ((k.kind === 'mnemonic' && typeof k.mnemonic === 'string') ||
        (k.kind === 'privateKey' && typeof k.privateKeyHex === 'string'));
    if (!ok) throw new CryptoError('BAD_VAULT', 'The vault content is corrupted');
  }
  return s as VaultSecrets;
}

function accountFor(secret: KeyringSecret, index: number, name: string, now: number): AccountMeta {
  const d = deriveAccount(secret, index);
  return {
    id: newId(),
    keyringId: secret.id,
    keyringKind: secret.kind,
    index,
    name,
    address: d.address,
    pubKey: d.pubKey,
    hidden: false,
    createdAt: now,
  };
}

export interface CreateVaultInput {
  password: string;
  secret: { kind: 'mnemonic'; mnemonic: string } | { kind: 'privateKey'; privateKeyHex: string };
  accountName?: string;
  now?: number;
  kdf?: EncryptOptions;
}

/** Builds and encrypts a new vault with one keyring and its first account. */
export async function createVault(
  input: CreateVaultInput,
): Promise<{ record: StoredVaultV2; secrets: VaultSecrets }> {
  assertPassword(input.password);
  const now = input.now ?? Date.now();
  const secret: KeyringSecret =
    input.secret.kind === 'mnemonic'
      ? {
          id: newId(),
          kind: 'mnemonic',
          mnemonic: normalizeMnemonic(input.secret.mnemonic),
          createdAt: now,
        }
      : {
          id: newId(),
          kind: 'privateKey',
          privateKeyHex: input.secret.privateKeyHex,
          createdAt: now,
        };
  const secrets: VaultSecrets = { v: 2, keyrings: [secret] };
  const account = accountFor(secret, 0, input.accountName ?? 'Account 1', now);
  const envelope = await encryptSecret(serializeSecrets(secrets), input.password, input.kdf);
  return {
    record: { version: 2, envelope, accounts: [account], selectedId: account.id, createdAt: now },
    secrets,
  };
}

/** Re-encrypts updated secrets (new keyring) with the password. */
export async function sealSecrets(
  secrets: VaultSecrets,
  password: string,
  kdf?: EncryptOptions,
): Promise<SecretEnvelope> {
  return encryptSecret(serializeSecrets(secrets), password, kdf);
}

/** Re-derives every account address from the secrets and fixes the public metadata. */
function repairAccounts(record: StoredVaultV2, secrets: VaultSecrets): boolean {
  let changed = false;
  const byId = new Map(secrets.keyrings.map((k) => [k.id, k]));
  const kept: AccountMeta[] = [];
  for (const a of record.accounts) {
    const secret = byId.get(a.keyringId);
    if (!secret) {
      changed = true;
      continue;
    }
    const d = deriveAccount(secret, a.index);
    if (d.address !== a.address || d.pubKey !== a.pubKey || a.keyringKind !== secret.kind) {
      kept.push({ ...a, address: d.address, pubKey: d.pubKey, keyringKind: secret.kind });
      changed = true;
    } else kept.push(a);
  }
  if (kept.length === 0 && secrets.keyrings[0]) {
    kept.push(accountFor(secrets.keyrings[0], 0, 'Account 1', Date.now()));
    changed = true;
  }
  record.accounts = kept;
  if (!kept.some((a) => a.id === record.selectedId) && kept[0]) {
    record.selectedId = kept[0].id;
    changed = true;
  }
  return changed;
}

async function migrateV1(record: StoredVaultV1, password: string): Promise<UnlockedVault> {
  const bytes = await decryptSecret(record.envelope, password);
  let mnemonic: string;
  try {
    mnemonic = normalizeMnemonic(utf8Decode(bytes));
  } finally {
    bytes.fill(0);
  }
  const now = Date.now();
  const secret: KeyringSecret = { id: newId(), kind: 'mnemonic', mnemonic, createdAt: now };
  const secrets: VaultSecrets = { v: 2, keyrings: [secret] };
  const count = Math.max(1, Math.min(100, Math.floor(record.accountCount || 1)));
  const accounts = Array.from({ length: count }, (_, i) =>
    accountFor(secret, i, `Account ${i + 1}`, now),
  );
  const envelope = await encryptSecret(serializeSecrets(secrets), password);
  return {
    record: {
      version: 2,
      envelope,
      accounts,
      selectedId: accounts[0]?.id ?? '',
      createdAt: now,
    },
    secrets,
    changed: true,
  };
}

/** Decrypts a stored vault (any version). Wrong password → `CryptoError('DECRYPT_FAILED')`. */
export async function unlockVault(stored: StoredVault, password: string): Promise<UnlockedVault> {
  if (stored.version === 1) return migrateV1(stored, password);
  if (stored.version !== 2) {
    throw new CryptoError(
      'UNSUPPORTED_VERSION',
      `Unsupported vault version ${String((stored as { version: unknown }).version)}`,
    );
  }
  parseEnvelope(stored.envelope);
  const bytes = await decryptSecret(stored.envelope, password);
  let secrets: VaultSecrets;
  try {
    secrets = parseSecrets(bytes);
  } finally {
    bytes.fill(0);
  }
  const record: StoredVaultV2 = { ...stored, accounts: stored.accounts.map((a) => ({ ...a })) };
  const changed = repairAccounts(record, secrets);
  return { record, secrets, changed };
}

/** New password for the same secrets (the old one must be right). */
export async function changeVaultPassword(
  stored: StoredVaultV2,
  oldPassword: string,
  newPassword: string,
  kdf?: EncryptOptions,
): Promise<StoredVaultV2> {
  assertPassword(newPassword);
  const envelope = await reencrypt(stored.envelope, oldPassword, newPassword, kdf);
  return { ...stored, envelope };
}

export function isStoredVault(v: unknown): v is StoredVault {
  const r = v as Partial<StoredVault> | null | undefined;
  return !!r && (r.version === 1 || r.version === 2) && typeof r.envelope === 'object';
}

/** New account record for a keyring (next derivation index for mnemonics). */
export function nextAccount(
  record: StoredVaultV2,
  secret: KeyringSecret,
  name?: string,
): AccountMeta {
  const used = record.accounts.filter((a) => a.keyringId === secret.id).map((a) => a.index);
  const index = secret.kind === 'mnemonic' ? (used.length ? Math.max(...used) + 1 : 0) : 0;
  return accountFor(secret, index, name ?? `Account ${record.accounts.length + 1}`, Date.now());
}
