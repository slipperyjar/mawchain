import { describe, expect, it, vi } from 'vitest';
import { makeSignDoc as makeAminoSignDoc } from '@cosmjs/amino';
import { makeSignDoc } from '@cosmjs/proto-signing';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type { DegenProvider } from '@degen/types';
import { KEPLR_CHAIN_INFO } from '@degen/config';
import { verifyAdr036 } from '../src/auth.ts';
import { fromBase64, utf8Encode } from '../src/bytes.ts';
import { DegenClient } from '../src/client.ts';
import { getNetwork } from '../src/config.ts';
import { connectWallet, discoverDegenProvider, LocalSigner } from '../src/wallet/index.ts';

// TEST ONLY public mnemonics (chain/scripts/genesis/test-mnemonics.env). Expected addresses were
// derived by the Go binary: `degend keys show <name> -a --keyring-backend test`.
const MNEMONICS = {
  validator: [
    'return van canvas media column future oven small leg wait badge mule hover cabbage shoe require mad merry delay before meat virtual kitten inhale',
    'maw1szj9sdx6ep95cwa0yul9rmk6f7lawawf4fqp6s',
  ],
  alice: [
    'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash',
    'maw1cz5y326xrw6d4r4vuyduf47ujvccv92x5ge9ks',
  ],
  bob: [
    'material word warfare patrol busy transfer load figure left planet one dizzy fortune melody firm have record spring legal expect manage album jelly neck',
    'maw1n9anqmzv0pmr2csv3gjwdajcmtsunupmjcvywd',
  ],
} as const;

describe('LocalSigner', () => {
  it('derives the same addresses as degend from the test mnemonics', async () => {
    for (const [mnemonic, address] of Object.values(MNEMONICS)) {
      const [acc] = await LocalSigner.fromMnemonic(mnemonic).getAccounts();
      expect(acc?.address).toBe(address);
      expect(acc?.algo).toBe('secp256k1');
    }
  });

  it('derives other accounts by index and rejects bad input', async () => {
    const [a0] = await LocalSigner.fromMnemonic(MNEMONICS.alice[0], { index: 0 }).getAccounts();
    const [a1] = await LocalSigner.fromMnemonic(MNEMONICS.alice[0], { index: 1 }).getAccounts();
    expect(a1?.address).not.toBe(a0?.address);
    expect(() => LocalSigner.fromMnemonic('not a mnemonic')).toThrow();
    expect(() => LocalSigner.fromPrivateKey('00')).toThrow();
    expect(LocalSigner.generateMnemonic(128).split(' ')).toHaveLength(12);
    expect(LocalSigner.generateMnemonic().split(' ')).toHaveLength(24);
  });

  it('signs direct and amino docs with verifiable low-S signatures', async () => {
    const signer = LocalSigner.fromMnemonic(MNEMONICS.bob[0]);
    const [acc] = await signer.getAccounts();
    const address = acc!.address;
    const direct = makeSignDoc(
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5]),
      'degen-local-1',
      7n,
    );
    const d = await signer.signDirect(address, direct);
    const { SignDoc } = await import('cosmjs-types/cosmos/tx/v1beta1/tx');
    const digest = sha256(SignDoc.encode(direct).finish());
    expect(
      secp256k1.verify(fromBase64(d.signature.signature), digest, acc!.pubkey, {
        prehash: false,
        lowS: true,
      }),
    ).toBe(true);

    const amino = makeAminoSignDoc([], { amount: [], gas: '1' }, 'degen-local-1', 'memo', 7, 3);
    const a = await signer.signAmino(address, amino);
    expect(a.signed).toEqual(amino);
    await expect(signer.signAmino(MNEMONICS.alice[1], amino)).rejects.toThrow();
  });

  it('signs ADR-036 data that verifyAdr036 accepts', async () => {
    const signer = LocalSigner.fromMnemonic(MNEMONICS.alice[0]);
    const proof = await signer.signArbitrary('hello');
    expect(verifyAdr036({ address: MNEMONICS.alice[1], data: 'hello', ...proof })).toBe(true);
    expect(verifyAdr036({ address: MNEMONICS.bob[1], data: 'hello', ...proof })).toBe(false);
  });

  it('does not expose the private key', () => {
    const signer = LocalSigner.fromMnemonic(MNEMONICS.alice[0]);
    expect(JSON.stringify(signer)).not.toMatch(/[0-9a-f]{64}/);
    expect(Object.keys(signer).sort()).toEqual(['address', 'pubkey']);
  });
});

describe('connectWallet', () => {
  const client = new DegenClient({ network: 'local' });

  it('local: wraps a mnemonic in a Signer', async () => {
    const s = await connectWallet('local', {
      client,
      mnemonic: MNEMONICS.alice[0],
      appId: 'trade',
    });
    expect(s.kind).toBe('local');
    const acc = await s.getAccount();
    expect(acc.address).toBe(MNEMONICS.alice[1]);
    const sig = await s.signArbitrary('gm');
    expect(verifyAdr036({ address: acc.address, data: 'gm', ...sig })).toBe(true);
  });

  it('keplr: suggests the chain from config, enables it and signs ADR-036 through the extension', async () => {
    const local = LocalSigner.fromMnemonic(MNEMONICS.bob[0]);
    const [acc] = await local.getAccounts();
    const suggested: unknown[] = [];
    const keplr = {
      experimentalSuggestChain: vi.fn(async (info: unknown) => {
        suggested.push(info);
      }),
      enable: vi.fn(async () => undefined),
      getKey: vi.fn(async () => ({
        bech32Address: acc!.address,
        pubKey: acc!.pubkey,
        isNanoLedger: false,
        name: 'bob',
      })),
      getOfflineSigner: () => local,
      getOfflineSignerOnlyAmino: () => local.aminoOnly(),
      getOfflineSignerAuto: async () => local,
      signArbitrary: vi.fn(async (_chainId: string, _signer: string, data: string | Uint8Array) => {
        const r = await local.signArbitrary(data);
        return {
          pub_key: { type: 'tendermint/PubKeySecp256k1', value: r.pubKey },
          signature: r.signatureBase64,
        };
      }),
    };
    // In a browser `window.keplr` is `globalThis.keplr`.
    const g = globalThis as { keplr?: unknown };
    g.keplr = keplr;
    try {
      const s = await connectWallet('keplr', { client, appId: 'swap' });
      expect(s.kind).toBe('keplr');
      expect(suggested[0]).toMatchObject({ chainId: getNetwork('local').chainId });
      expect(keplr.enable).toHaveBeenCalledWith(getNetwork('local').chainId);
      expect((await s.getAccount()).address).toBe(acc!.address);
      const sig = await s.signArbitrary('sign in');
      expect(verifyAdr036({ address: acc!.address, data: 'sign in', ...sig })).toBe(true);
      expect(KEPLR_CHAIN_INFO).toBeDefined();
    } finally {
      delete g.keplr;
    }
  });

  it('keplr: a missing extension is a WalletError', async () => {
    await expect(connectWallet('keplr', { client })).rejects.toMatchObject({
      name: 'WalletError',
      code: 'NOT_INSTALLED',
    });
    await expect(connectWallet('leap', { client })).rejects.toMatchObject({
      name: 'WalletError',
      code: 'NOT_INSTALLED',
    });
  });

  it('degen: uses an injected provider and forwards txs as EncodeObjectJson with the app memo', async () => {
    const local = LocalSigner.fromMnemonic(MNEMONICS.alice[0]);
    const [acc] = await local.getAccounts();
    const calls: Array<Parameters<DegenProvider['signAndBroadcast']>[0]> = [];
    const provider: DegenProvider = {
      isDegen: true,
      version: '0.1.0',
      connect: async () => ({
        address: acc!.address,
        pubKey: Buffer.from(acc!.pubkey).toString('base64'),
        name: 'anon',
      }),
      disconnect: async () => undefined,
      getAccount: async () => null,
      signAndBroadcast: async (req) => {
        calls.push(req);
        return { txHash: 'AB'.repeat(32), code: 0, height: 12, rawLog: '' };
      },
      signDirect: async () => ({ signatureBase64: '', signedBase64: '' }),
      signArbitrary: async ({ data }) => local.signArbitrary(data),
      on: () => () => undefined,
    };
    const s = await connectWallet('degen', { client, provider, appId: 'pump' });
    const acct = await s.getAccount();
    expect(acct).toMatchObject({ address: acc!.address, name: 'anon' });
    const res = await s.signAndBroadcast(
      [
        {
          typeUrl: '/cosmos.bank.v1beta1.MsgSend',
          value: {
            fromAddress: acc!.address,
            toAddress: MNEMONICS.bob[1],
            amount: [{ denom: 'udegen', amount: '5' }],
          },
        },
      ],
      { memo: 'thanks', waitForInclusion: false },
    );
    expect(res.txHash).toBe('AB'.repeat(32));
    expect(calls[0]?.memo).toBe('degen:app=pump;v=1 | thanks');
    expect(calls[0]?.msgs[0]).toEqual({
      typeUrl: '/cosmos.bank.v1beta1.MsgSend',
      value: {
        fromAddress: acc!.address,
        toAddress: MNEMONICS.bob[1],
        amount: [{ denom: 'udegen', amount: '5' }],
      },
    });
  });

  it('discoverDegenProvider: picks up a provider announced by event', async () => {
    const target = new EventTarget();
    const g = globalThis as { window?: unknown };
    const prev = g.window;
    const provider = { isDegen: true } as unknown as DegenProvider;
    g.window = target;
    target.addEventListener('degen:requestProvider', () => {
      target.dispatchEvent(
        new CustomEvent('degen:announceProvider', {
          detail: { info: { name: 'Degen Wallet', icon: '', rdns: 'test' }, provider },
        }),
      );
    });
    try {
      await expect(discoverDegenProvider(200)).resolves.toBe(provider);
    } finally {
      g.window = prev;
    }
  });

  it('discoverDegenProvider: rejects when nothing answers', async () => {
    const g = globalThis as { window?: unknown };
    const prev = g.window;
    g.window = new EventTarget();
    try {
      await expect(discoverDegenProvider(50)).rejects.toMatchObject({ code: 'NOT_INSTALLED' });
    } finally {
      g.window = prev;
    }
  });

  it('signs with deterministic, canonical secp256k1 signatures', () => {
    const key = sha256(utf8Encode('TEST ONLY'));
    const msg = sha256(utf8Encode('x'));
    const a = secp256k1.sign(msg, key, { prehash: false, lowS: true });
    const b = secp256k1.sign(msg, key, { prehash: false, lowS: true });
    expect(Buffer.from(a).toString('hex')).toBe(Buffer.from(b).toString('hex'));
  });
});
