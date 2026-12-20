import { describe, expect, it } from 'vitest';
import { toBech32 } from '../src/address.ts';
import {
  decodeMsg,
  decodeMsgJson,
  missingDecoders,
  txRisk,
  DECODED_TYPE_URLS,
} from '../src/decode/index.ts';
import { ValidationError } from '../src/errors.ts';
import * as msgs from '../src/msgs/index.ts';
import {
  createRegistry,
  encodeValue,
  toEncodeObjectJson,
  MSG_TYPES,
} from '../src/registry/index.ts';
import { deriveTA } from '../src/ta.ts';

const alice = toBech32(new Uint8Array(20).fill(1));
const bob = toBech32(new Uint8Array(20).fill(2));
const salt = '11'.repeat(32);
const ta = deriveTA(alice, salt);
const valoper = toBech32(new Uint8Array(20).fill(3), 'mawvaloper');

describe('msgs', () => {
  it('builds a curve buy with integer strings', () => {
    const m = msgs.launchpad.buy({ buyer: alice, ta, quoteIn: 120_000_000n, minTokensOut: '0' });
    expect(m).toEqual({
      typeUrl: '/degen.launchpad.v1.MsgBuy',
      value: { buyer: alice, ta, quoteIn: '120000000', minTokensOut: '0' },
    });
    expect(encodeValue(m).length).toBeGreaterThan(0);
  });

  it('refuses floats, TA recipients and bad names', () => {
    expect(() => msgs.launchpad.buy({ buyer: alice, ta, quoteIn: 1.5, minTokensOut: '0' })).toThrow(
      ValidationError,
    );
    expect(() =>
      msgs.bank.send({ from: alice, to: ta, amount: { denom: 'udegen', amount: '1' } }),
    ).toThrow(/wallet address/);
    expect(() => msgs.names.register({ owner: alice, name: 'xn--abc', years: 1 })).toThrow(
      ValidationError,
    );
    expect(() =>
      msgs.launchpad.create({ creator: alice, salt: 'zz', symbol: 'PEPE', name: 'Pepe' }),
    ).toThrow(/32 bytes/);
    expect(() =>
      msgs.launchpad.create({ creator: alice, salt, symbol: 'pepe', name: 'Pepe' }),
    ).toThrow(/symbol/);
    expect(() =>
      msgs.launchpad.create({ creator: alice, salt, symbol: 'PEPE', name: 'Pe\u202epe' }),
    ).toThrow(/forbidden/);
  });

  it('builds the screener boost payment (MsgFundCommunityPool + boost memo, 02 §1.6)', () => {
    const m = msgs.distribution.fundCommunityPool({
      depositor: alice,
      amount: { denom: 'udegen', amount: 25_000_000n },
    });
    expect(m).toEqual({
      typeUrl: '/cosmos.distribution.v1beta1.MsgFundCommunityPool',
      value: { depositor: alice, amount: [{ denom: 'udegen', amount: '25000000' }] },
    });
    expect(encodeValue(m).length).toBeGreaterThan(0);
    expect(decodeMsg(m).title).toBe('Fund community pool');
    expect(() =>
      msgs.distribution.fundCommunityPool({
        depositor: alice,
        amount: { denom: 'udegen', amount: '0' },
      }),
    ).toThrow(ValidationError);
  });

  it('normalizes names and sorts coins', () => {
    expect(msgs.names.register({ owner: alice, name: 'Anon.degen', years: 2 }).value.name).toBe(
      'anon',
    );
    const send = msgs.bank.send({
      from: alice,
      to: bob,
      amount: [
        { denom: `t/${ta}`, amount: '5' },
        { denom: 'udegen', amount: 7 },
      ],
    });
    expect(send.value.amount.map((c) => c.denom)).toEqual([`t/${ta}`, 'udegen']);
  });

  it('collects every issue', () => {
    try {
      msgs.amm.swapExactIn({
        sender: 'x',
        routes: [],
        tokenIn: { denom: 'udegen', amount: '0' },
        minAmountOut: '-1',
      });
      throw new Error('expected a ValidationError');
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect((e as ValidationError).issues.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('builds NFT phases with timestamps and roots', () => {
    const m = msgs.nftlaunch.createCollection({
      creator: alice,
      salt,
      symbol: 'APES',
      name: 'Apes',
      baseUri: 'ipfs://cid/',
      maxSupply: 100,
      royaltyBps: 500,
      phases: [{ name: 'Public', start: 1_765_190_000_123, price: '1000000', perWalletLimit: 5 }],
    });
    expect(m.value.phases[0]).toEqual({
      name: 'Public',
      startTime: { seconds: '1765190000', nanos: 123_000_000 },
      endTime: undefined,
      price: '1000000',
      perWalletLimit: 5,
      merkleRoot: new Uint8Array(),
    });
    expect(m.value.transferable).toBe(true);
  });

  it('reveal later: an empty base URI needs the placeholder (01 §10)', () => {
    const base = {
      creator: alice,
      salt,
      symbol: 'RATS',
      name: 'Rats',
      maxSupply: 20,
      royaltyBps: 0,
      phases: [],
    };
    const m = msgs.nftlaunch.createCollection({
      ...base,
      placeholderUri: 'https://media.degen.example/collections/ab/placeholder.json',
    });
    expect(m.value.baseUri).toBe('');
    expect(() => msgs.nftlaunch.createCollection(base)).toThrow(ValidationError);
    expect(() =>
      msgs.nftlaunch.createCollection({ ...base, baseUri: 'https://x.example/no-slash' }),
    ).toThrow(ValidationError);
  });
});

describe('msgs.bridge', () => {
  const wrapped = deriveTA(bob, salt);
  it('builds a withdrawal with integer strings', () => {
    const m = msgs.bridge.out({
      sender: alice,
      ta: wrapped,
      amount: 5_000_000n,
      destChain: 'base-sepolia',
      destAddress: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    });
    expect(m).toEqual({
      typeUrl: '/degen.bridge.v1.MsgBridgeOut',
      value: {
        sender: alice,
        ta: wrapped,
        amount: '5000000',
        destChain: 'base-sepolia',
        destAddress: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
      },
    });
    const d = decodeMsg({
      typeUrl: m.typeUrl,
      value: encodeValue(m),
    });
    expect(d.title).toBe('Bridge out');
    expect(d.risk).toBe('warn');
    expect(d.summary).toContain('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed on base-sepolia');
  });

  it('refuses floats, zero and malformed destinations', () => {
    const base = {
      sender: alice,
      ta: wrapped,
      amount: '1',
      destChain: 'solana-devnet',
      destAddress: '62TjFhifEi4bkhpKVBmawfygki6vSZchvC5kBDc6wWxr',
    };
    expect(msgs.bridge.out(base).value.amount).toBe('1');
    expect(() => msgs.bridge.out({ ...base, amount: '1.5' })).toThrow(ValidationError);
    expect(() => msgs.bridge.out({ ...base, amount: 0 })).toThrow(ValidationError);
    expect(() => msgs.bridge.out({ ...base, destAddress: 'not an address' })).toThrow(
      ValidationError,
    );
    expect(() => msgs.bridge.out({ ...base, destChain: 'Base Sepolia' })).toThrow(ValidationError);
    expect(() => msgs.bridge.out({ ...base, ta: alice })).toThrow(ValidationError);
  });

  it('builds attester votes and signatures', () => {
    const vote = msgs.bridge.submitInbound({
      attester: alice,
      chain: 'base-sepolia',
      originTxId: `0x${'ab'.repeat(32)}`,
      eventIndex: 3,
      originAsset: '0x0000000000000000000000000000000000000000',
      amount: 10n ** 18n,
      recipient: bob,
      depositNonce: 7n,
    });
    expect(vote.value).toMatchObject({
      amount: '1000000000000000000',
      depositNonce: '7',
      eventIndex: 3,
    });
    const sig = msgs.bridge.submitOutboundSig({
      attester: alice,
      outboundId: 1n,
      signature: 'ab'.repeat(65),
    });
    expect(sig.value.signature).toHaveLength(65);
    expect(() =>
      msgs.bridge.submitOutboundSig({
        attester: alice,
        outboundId: 1n,
        signature: 'ab'.repeat(63),
      }),
    ).toThrow(ValidationError);
    expect(decodeMsg({ typeUrl: sig.typeUrl, value: encodeValue(sig) }).title).toBe(
      'Sign withdrawal',
    );
  });
});

describe('decode', () => {
  it('has a decoder for every type URL of the registry', () => {
    expect(missingDecoders()).toEqual([]);
    const registry = createRegistry();
    for (const url of DECODED_TYPE_URLS) expect(registry.lookupType(url), url).toBeDefined();
    expect(DECODED_TYPE_URLS.length).toBe(MSG_TYPES.size);
  });

  it('reads a curve buy like a person', () => {
    const m = msgs.launchpad.buy({ buyer: alice, ta, quoteIn: '120000000', minTokensOut: '1' });
    const d = decodeMsg(
      { typeUrl: m.typeUrl, value: encodeValue(m) },
      { token: (denom) => (denom === `t/${ta}` ? { symbol: 'PEPE', decimals: 6 } : undefined) },
    );
    expect(d.summary).toBe('Buy PEPE for 120 DEGEN on curve');
    expect(d.risk).toBe('normal');
    expect(d.known).toBe(true);
  });

  it('warns about zero minimums and dangerous types', () => {
    const buy = msgs.launchpad.buy({ buyer: alice, ta, quoteIn: '1', minTokensOut: '0' });
    expect(decodeMsg(buy).risk).toBe('warn');
    const params = msgs.governance.amm({ authority: alice, params: {} });
    expect(decodeMsg(params).risk).toBe('danger');
    const unknown = decodeMsg({
      typeUrl: '/cosmos.authz.v1beta1.MsgGrant',
      value: new Uint8Array(),
    });
    expect(unknown).toMatchObject({ title: 'Unknown message', risk: 'danger', known: false });
    expect(txRisk([decodeMsg(buy), unknown])).toBe('danger');
  });

  it('sets and removes the primary name', () => {
    const set = msgs.names.setPrimary({ owner: alice, name: 'Anon.degen' });
    expect(set.value.name).toBe('anon');
    expect(decodeMsg(set).summary).toBe('Show anon.degen as your name');
    const clear = msgs.names.setPrimary({ owner: alice, name: '' });
    expect(clear.value.name).toBe('');
    expect(decodeMsg(clear)).toMatchObject({
      title: 'Remove primary name',
      summary: 'Show your address instead of a name',
    });
    expect(() => msgs.names.setPrimary({ owner: alice, name: 'a' })).toThrow();
  });

  it('strips bidi and control characters from untrusted strings', () => {
    const m = msgs.names.transfer({ owner: alice, name: 'anon', to: bob });
    const d = decodeMsg(m, { name: (a) => (a === bob ? 'b\u202eob' : null) });
    expect(d.summary).toBe('Give anon.degen to bob.degen');
    expect(d.risk).toBe('warn');
  });

  it('decodes proto3 JSON from the wallet provider', () => {
    const m = msgs.bank.send({
      from: alice,
      to: bob,
      amount: { denom: 'udegen', amount: '2500000' },
    });
    const d = decodeMsgJson(toEncodeObjectJson(m));
    expect(d.summary).toBe(
      `Send 2.5 DEGEN to ${bob.slice(0, bob.indexOf('1') + 5)}…${bob.slice(-4)}`,
    );
  });

  it('decodes standard staking messages', () => {
    const m = msgs.staking.delegate({
      delegator: alice,
      validator: valoper,
      amount: { denom: 'udegen', amount: '1000000' },
    });
    expect(decodeMsg(m).title).toBe('Stake');
  });

  it('shows a message with missing nested fields as undecodable instead of throwing', () => {
    for (const typeUrl of MSG_TYPES.keys()) {
      expect(() => decodeMsg({ typeUrl, value: {} }), typeUrl).not.toThrow();
    }
    const swap = decodeMsg({ typeUrl: '/degen.amm.v1.MsgSwapExactIn', value: {} });
    expect(swap).toMatchObject({ title: 'Unknown message', risk: 'danger', known: false });
    expect(swap.riskReason).toBe('The message could not be decoded');
  });
});

describe('decodeTxBytes', () => {
  it('unpacks a signed tx into hash, memo, fee and decodable messages', async () => {
    const { TxRaw, TxBody, AuthInfo, Fee } = await import('cosmjs-types/cosmos/tx/v1beta1/tx');
    const { decodeTxBytes } = await import('../src/decode/index.ts');
    const { txHashOf } = await import('../src/tx.ts');
    const registry = createRegistry();
    const send = msgs.bank.send({
      from: alice,
      to: bob,
      amount: [{ denom: 'udegen', amount: '5000000' }],
    });
    const body = TxBody.fromPartial({
      messages: [{ typeUrl: send.typeUrl, value: registry.encode(send) }],
      memo: 'degen:app=scan;v=1',
    });
    const auth = AuthInfo.fromPartial({
      fee: Fee.fromPartial({ amount: [{ denom: 'udegen', amount: '2500' }], gasLimit: 200_000n }),
      signerInfos: [{}],
    });
    const bytes = TxRaw.encode(
      TxRaw.fromPartial({
        bodyBytes: TxBody.encode(body).finish(),
        authInfoBytes: AuthInfo.encode(auth).finish(),
        signatures: [new Uint8Array(64)],
      }),
    ).finish();
    const v = decodeTxBytes(bytes);
    expect(v.hash).toBe(txHashOf(bytes));
    expect(v.memo).toBe('degen:app=scan;v=1');
    expect(v.fee).toEqual({
      amount: [{ denom: 'udegen', amount: '2500' }],
      gasLimit: '200000',
      payer: '',
      granter: '',
    });
    expect(v.signerCount).toBe(1);
    const d = decodeMsg(v.messages[0]!);
    expect(d.known).toBe(true);
    expect(d.summary).toContain('5 DEGEN');
  });

  it('throws on bytes that are not a tx', async () => {
    const { decodeTxBytes } = await import('../src/decode/index.ts');
    expect(() => decodeTxBytes(new Uint8Array([0xff, 0xff, 0xff]))).toThrow();
  });
});
