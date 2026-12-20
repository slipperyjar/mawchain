import { describe, expect, it } from 'vitest';
import { LocalSigner, fromHex } from '@degen/sdk';
import {
  MAX_TRADING_WALLETS,
  TradingVault,
  VAULT_KEY,
  VaultError,
  cleanWalletLabel,
  parsePrivateKey,
} from '../src/vault/vault';
import { MemoryStore } from '../src/vault/kv';

// the SDK minimum; production envelopes use the SDK default (600k)
const KDF = { iterations: 100_000 };
const PW = 'correct horse battery';
const KEY_HEX = '1f'.repeat(32);

const vault = () => {
  const store = new MemoryStore();
  return { store, v: new TradingVault(store, KDF) };
};

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof VaultError ? e.code : `other:${(e as Error).message}`;
  }
  return 'ok';
};

describe('trading vault', () => {
  it('creates a wallet, stores only an envelope and unlocks it with the password', async () => {
    const { store, v } = vault();
    const added = await v.create('Sniper 1', PW);
    const address = LocalSigner.fromPrivateKey(added.privateKey).address;
    expect(added.meta.address).toBe(address);
    const raw = JSON.stringify(await store.get(VAULT_KEY));
    const hex = Array.from(added.privateKey, (b) => b.toString(16).padStart(2, '0')).join('');
    expect(raw).not.toContain(hex);
    expect(raw).not.toContain(PW);
    const keys = await v.unlock(PW);
    expect(keys).toHaveLength(1);
    expect(LocalSigner.fromPrivateKey(keys[0]!.privateKey).address).toBe(address);
  });

  it('refuses a wrong password, a weak first password and a sixth wallet', async () => {
    const { v } = vault();
    expect(await code(v.create('a', 'short'))).toBe('WEAK_PASSWORD');
    await v.create('a', PW);
    expect(await code(v.unlock('wrong password'))).toBe('WRONG_PASSWORD');
    expect(await code(v.create('b', 'another password'))).toBe('WRONG_PASSWORD');
    for (let i = 1; i < MAX_TRADING_WALLETS; i++) await v.create(`w${i}`, PW);
    expect(await code(v.create('six', PW))).toBe('FULL');
    expect(await v.list()).toHaveLength(MAX_TRADING_WALLETS);
  });

  it('imports a key once and rejects malformed keys', async () => {
    const { v } = vault();
    const meta = (await v.importKey(`0x${KEY_HEX}`, 'Imported', PW)).meta;
    expect(meta.address).toBe(LocalSigner.fromPrivateKey(fromHex(KEY_HEX)).address);
    expect(meta.source).toBe('imported');
    expect(await code(v.importKey(KEY_HEX, 'again', PW))).toBe('DUPLICATE');
    expect(await code(v.importKey('zz', 'bad', PW))).toBe('BAD_KEY');
    expect(() => parsePrivateKey('00'.repeat(32))).toThrow(VaultError);
  });

  it('exports a key only with the password again', async () => {
    const { v } = vault();
    const { meta } = await v.importKey(KEY_HEX, 'x', PW);
    expect(await code(v.exportKey(meta.id, 'nope nope'))).toBe('WRONG_PASSWORD');
    expect(await v.exportKey(meta.id, PW)).toBe(KEY_HEX);
  });

  it('renames, removes with the password and erases', async () => {
    const { v } = vault();
    const a = (await v.create('a', PW)).meta;
    await v.create('b', PW);
    expect((await v.rename(a.id, '\u202Eevil\u200B name')).label).toBe('evil name');
    expect(await code(v.remove(a.id, 'bad password'))).toBe('WRONG_PASSWORD');
    await v.remove(a.id, PW);
    expect((await v.list()).map((w) => w.label)).toEqual(['b']);
    await v.erase();
    expect(await v.list()).toEqual([]);
  });

  it('cleans labels and falls back when empty', () => {
    expect(cleanWalletLabel('  \u0000  ', 'Wallet 2')).toBe('Wallet 2');
    expect(cleanWalletLabel('x'.repeat(40), 'f')).toHaveLength(20);
  });
});
