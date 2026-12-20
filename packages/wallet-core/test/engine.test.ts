import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROVIDER_ERROR_CODES } from '@degen/types';
import { TxError } from '@degen/sdk/core';
import { TxBody, AuthInfo } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { WalletEngine } from '../src/engine.ts';
import { MemoryStore } from '../src/storage.ts';
import { STORAGE_KEYS } from '../src/constants.ts';
import {
  ALICE,
  BOB,
  FAKE_KDF_NOTE,
  FAST_KDF,
  FakeChain,
  ManualScheduler,
  PASSWORD,
  tick,
} from './helpers.ts';
import fixture from './fixtures/degend-keys.json' with { type: 'json' };

void FAKE_KDF_NOTE;
const addr = (name: string, i = 0) =>
  fixture.cases.find((c) => c.name === name && c.index === i)!.address;
const DAPP = 'https://pump.degen.example';

function setup(opts: { chain?: FakeChain; store?: MemoryStore } = {}) {
  const chain = opts.chain ?? new FakeChain();
  const store = opts.store ?? new MemoryStore();
  const scheduler = new ManualScheduler();
  const events: Array<{ event: string; payload: unknown; origins: string[] }> = [];
  const requests: string[] = [];
  const engine = new WalletEngine({
    store,
    scheduler,
    kdf: FAST_KDF,
    clientFactory: () => chain.client(),
    onProviderEvent: (event, payload, origins) => events.push({ event, payload, origins }),
    onRequest: (r) => requests.push(r.id),
  });
  return { engine, chain, store, scheduler, events, requests };
}

async function created(opts: Parameters<typeof setup>[0] = {}) {
  const s = setup(opts);
  await s.engine.createWallet({
    secret: { kind: 'mnemonic', mnemonic: ALICE },
    password: PASSWORD,
  });
  s.chain.fund(addr('alice'));
  s.chain.lastAddress = addr('alice');
  return s;
}

async function connected(opts: Parameters<typeof setup>[0] = {}) {
  const s = await created(opts);
  const p = s.engine.handleProviderRequest(DAPP, 'connect', {});
  await tick();
  const view = await s.engine.getState();
  await s.engine.approveRequest(view.requests[0]!.id);
  await p;
  return s;
}

async function waitPrepared(engine: WalletEngine) {
  await vi.waitFor(async () => {
    const p = (await engine.getState()).requests[0]?.payload;
    if (!p || p.kind !== 'tx' || !p.prepared) throw new Error('still preparing');
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('WalletEngine: vault and accounts', () => {
  it('starts empty, creates, locks and unlocks', async () => {
    const { engine, store } = setup();
    expect((await engine.getState()).status).toBe('empty');
    await engine.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    let v = await engine.getState();
    expect(v.status).toBe('unlocked');
    expect(v.accounts[0]?.address).toBe(addr('alice'));
    expect(store.dump()).not.toContain('staff enlist');
    await engine.lock();
    expect((await engine.getState()).status).toBe('locked');
    await expect(engine.unlock('nope nope nope')).rejects.toThrow(/Wrong password/);
    await engine.unlock(PASSWORD);
    v = await engine.getState();
    expect(v.status).toBe('unlocked');
    await expect(
      engine.createWallet({ secret: { kind: 'mnemonic', mnemonic: BOB }, password: PASSWORD }),
    ).rejects.toThrow(/already exists/);
  });

  it('reloads from storage locked, with public metadata only', async () => {
    const { store } = await created();
    const again = setup({ store });
    const v = await again.engine.getState();
    expect(v.status).toBe('locked');
    expect(v.accounts[0]?.address).toBe(addr('alice'));
  });

  it('auto-locks when the timer fires and clamps the delay to 1–60 minutes', async () => {
    const { engine, scheduler } = await created();
    const v = await engine.getState();
    expect(v.settings.autoLockMinutes).toBe(15);
    expect(scheduler.at! - Date.now()).toBeGreaterThan(14 * 60_000);
    await engine.updateSettings({ autoLockMinutes: 500 });
    expect((await engine.getState()).settings.autoLockMinutes).toBe(60);
    await engine.updateSettings({ autoLockMinutes: 0 });
    expect((await engine.getState()).settings.autoLockMinutes).toBe(1);
    scheduler.fire();
    await tick();
    expect((await engine.getState()).status).toBe('locked');
  });

  it('adds HD accounts, imports a key, renames, hides and selects', async () => {
    const { engine, events } = await connected();
    const id2 = await engine.addAccount({});
    let v = await engine.getState();
    expect(v.accounts.find((a) => a.id === id2)?.address).toBe(addr('alice', 1));
    expect(v.selectedId).toBe(id2);
    expect(events.find((e) => e.event === 'accountChanged')).toMatchObject({ origins: [DAPP] });
    await expect(
      engine.importAccount({ secret: { kind: 'mnemonic', mnemonic: ALICE }, password: PASSWORD }),
    ).rejects.toThrow(/already/);
    await expect(
      engine.importAccount({
        secret: { kind: 'mnemonic', mnemonic: BOB },
        password: 'wrong password',
      }),
    ).rejects.toThrow();
    const idBob = await engine.importAccount({
      secret: { kind: 'mnemonic', mnemonic: BOB },
      password: PASSWORD,
      name: 'Bob‮',
    });
    v = await engine.getState();
    expect(v.accounts.find((a) => a.id === idBob)).toMatchObject({
      address: addr('bob'),
      name: 'Bob',
    });
    await engine.renameAccount(idBob, '  Trench  ');
    await engine.setAccountHidden(idBob, true);
    v = await engine.getState();
    expect(v.accounts.find((a) => a.id === idBob)).toMatchObject({ name: 'Trench', hidden: true });
    expect(v.selectedId).not.toBe(idBob);
    // The imported phrase survives a lock/unlock (re-encrypted into the vault).
    await engine.lock();
    await engine.unlock(PASSWORD);
    expect(
      await engine.revealSecret(v.accounts.find((a) => a.id === idBob)!.keyringId, PASSWORD),
    ).toBe(BOB);
    await expect(engine.revealSecret(v.accounts[0]!.keyringId, 'bad password')).rejects.toThrow();
  });

  it('resets everything and tells connected sites', async () => {
    const { engine, events, store } = await connected();
    await engine.resetWallet();
    expect((await engine.getState()).status).toBe('empty');
    expect(await store.get(STORAGE_KEYS.vault)).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ event: 'disconnect', origins: [DAPP] });
  });
});

describe('WalletEngine: provider (02 §5)', () => {
  it('answers 4100 before connect and null for getAccount', async () => {
    const { engine } = await created();
    expect(await engine.handleProviderRequest(DAPP, 'getAccount', {})).toBeNull();
    for (const m of ['signAndBroadcast', 'signArbitrary', 'signDirect']) {
      await expect(
        engine.handleProviderRequest(DAPP, m, { data: 'x', msgs: [] }),
      ).rejects.toMatchObject({
        code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
      });
    }
    await expect(
      engine.handleProviderRequest(DAPP, 'eth_sendTransaction', {}),
    ).rejects.toMatchObject({
      code: PROVIDER_ERROR_CODES.UNSUPPORTED_METHOD,
    });
  });

  it('connects after approval, then answers without a prompt; chain mismatch is 4901', async () => {
    const { engine, requests } = await created();
    await expect(
      engine.handleProviderRequest(DAPP, 'connect', { chainId: 'other-1' }),
    ).rejects.toMatchObject({
      code: PROVIDER_ERROR_CODES.CHAIN_MISMATCH,
    });
    const p = engine.handleProviderRequest(DAPP, 'connect', { chainId: 'degen-local-1' });
    await tick();
    expect(requests).toHaveLength(1);
    await engine.approveRequest(requests[0]!);
    expect(await p).toMatchObject({ address: addr('alice') });
    expect(await engine.handleProviderRequest(DAPP, 'connect', {})).toMatchObject({
      address: addr('alice'),
    });
    expect(requests).toHaveLength(1);
    expect((await engine.getState()).sites.map((s) => s.origin)).toEqual([DAPP]);
  });

  it('a rejected connect gives 4001; requests expire after 5 minutes with 4002', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { engine } = await created();
    const p1 = engine.handleProviderRequest(DAPP, 'connect', {});
    await vi.advanceTimersByTimeAsync(0);
    await engine.rejectRequest((await engine.getState()).requests[0]!.id);
    await expect(p1).rejects.toMatchObject({ code: PROVIDER_ERROR_CODES.USER_REJECTED });
    const p2 = engine.handleProviderRequest(DAPP, 'connect', {});
    const caught = p2.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 10);
    expect(await caught).toMatchObject({ code: PROVIDER_ERROR_CODES.REQUEST_EXPIRED });
    expect((await engine.getState()).requests).toHaveLength(0);
  });

  it('signAndBroadcast: simulates, shows balance changes, signs the same msgs and returns after CheckTx', async () => {
    const chain = new FakeChain({
      events: (me) => [
        {
          type: 'coin_spent',
          attributes: [
            { key: 'spender', value: me },
            { key: 'amount', value: '1udegen' },
          ],
        },
        {
          type: 'coin_spent',
          attributes: [
            { key: 'spender', value: me },
            { key: 'amount', value: '5000000udegen' },
          ],
        },
      ],
    });
    const { engine } = await connected({ chain });
    const msg = {
      typeUrl: '/cosmos.bank.v1beta1.MsgSend',
      value: {
        fromAddress: addr('alice'),
        toAddress: addr('bob'),
        amount: [{ denom: 'udegen', amount: '5000000' }],
      },
    };
    const p = engine.handleProviderRequest(DAPP, 'signAndBroadcast', {
      msgs: [msg],
      memo: 'degen:app=pump;v=1',
    });
    await vi.waitFor(async () =>
      expect((await engine.getState()).requests[0]?.payload).toMatchObject({
        prepared: { gasUsed: 100_000 },
      }),
    );
    const r = (await engine.getState()).requests[0]!;
    if (r.payload.kind !== 'tx' || !r.payload.prepared) throw new Error('not prepared');
    expect(r.payload.prepared.balanceChanges).toEqual([{ denom: 'udegen', amount: '-5000000' }]);
    expect(r.payload.prepared.fee).toEqual({
      amount: [{ denom: 'udegen', amount: '1300' }],
      gas: '130000',
    });
    expect(r.payload.prepared.decoded[0]?.title).toBe('Send');
    expect(r.originCheck.level).toBe('official');
    await engine.approveRequest(r.id);
    const res = (await p) as { txHash: string; code: number; height: number | null };
    expect(res).toMatchObject({ code: 0, height: null });
    expect(res.txHash).toMatch(/^[0-9A-F]{64}$/);
    const raw = chain.rawTx();
    expect(TxBody.decode(raw.bodyBytes).memo).toBe('degen:app=pump;v=1');
    expect(AuthInfo.decode(raw.authInfoBytes).fee?.gasLimit).toBe(130_000n);
  });

  it('danger needs the checkbox; a failing simulation blocks approval', async () => {
    const chain = new FakeChain({
      simulateError: new TxError({ codespace: 'sdk', code: 5, rawLog: 'insufficient funds' }),
    });
    const { engine } = await connected({ chain });
    const ta = 'maw1' + 'q'.repeat(52);
    void ta;
    const authz = {
      typeUrl: '/cosmos.authz.v1beta1.MsgGrant',
      value: { granter: addr('alice'), grantee: addr('bob') },
    };
    const p = engine.handleProviderRequest(DAPP, 'signAndBroadcast', { msgs: [authz] });
    const caught = p.catch((e: unknown) => e);
    await waitPrepared(engine);
    const r = (await engine.getState()).requests[0]!;
    if (r.payload.kind !== 'tx' || !r.payload.prepared) throw new Error('not prepared');
    expect(r.payload.prepared.assessment).toMatchObject({ risk: 'danger', requiresAck: true });
    await expect(engine.approveRequest(r.id)).rejects.toThrow(/Tick the box/);
    await expect(engine.approveRequest(r.id, { acknowledged: true })).rejects.toThrow(
      /Unknown message|cannot be signed/,
    );
    await engine.rejectRequest(r.id);
    expect(await caught).toMatchObject({ code: PROVIDER_ERROR_CODES.USER_REJECTED });

    const send = {
      typeUrl: '/cosmos.bank.v1beta1.MsgSend',
      value: {
        fromAddress: addr('alice'),
        toAddress: addr('bob'),
        amount: [{ denom: 'udegen', amount: '1' }],
      },
    };
    const p2 = engine
      .handleProviderRequest(DAPP, 'signAndBroadcast', { msgs: [send] })
      .catch((e: unknown) => e);
    await waitPrepared(engine);
    const r2 = (await engine.getState()).requests[0]!;
    if (r2.payload.kind !== 'tx' || !r2.payload.prepared)
      throw new Error('not prepared ' + JSON.stringify(r2.payload));
    expect(r2.payload.prepared.simulateError?.title).toBe('Not enough DEGEN');
    await expect(engine.approveRequest(r2.id)).rejects.toThrow(/Not enough DEGEN/);
    await engine.rejectRequest(r2.id);
    await p2;
  });

  it('validates params', async () => {
    const { engine } = await connected();
    await expect(
      engine.handleProviderRequest(DAPP, 'signAndBroadcast', { msgs: [] }),
    ).rejects.toMatchObject({ code: PROVIDER_ERROR_CODES.INVALID_PARAMS });
    await expect(
      engine.handleProviderRequest(DAPP, 'signAndBroadcast', {
        msgs: [{ typeUrl: 'x', value: 1 }],
      }),
    ).rejects.toMatchObject({ code: PROVIDER_ERROR_CODES.INVALID_PARAMS });
    await expect(
      engine.handleProviderRequest(DAPP, 'signArbitrary', { data: '' }),
    ).rejects.toMatchObject({ code: PROVIDER_ERROR_CODES.INVALID_PARAMS });
    await expect(
      engine.handleProviderRequest('chrome-extension://abc', 'connect', {}),
    ).rejects.toMatchObject({ code: PROVIDER_ERROR_CODES.UNAUTHORIZED });
  });

  it('signArbitrary: sign-in for the right host verifies with the SDK', async () => {
    const { verifyAdr036, buildSignInMessage } = await import('@degen/sdk/auth');
    const { engine } = await connected();
    const message = buildSignInMessage({
      host: 'pump.degen.example',
      address: addr('alice'),
      nonce: 'n0nce-12345',
      issued: new Date().toISOString(),
    });
    const p = engine.handleProviderRequest(DAPP, 'signArbitrary', { data: message });
    await tick();
    const r = (await engine.getState()).requests[0]!;
    expect(r.payload).toMatchObject({
      kind: 'arbitrary',
      assessment: { kind: 'sign-in', risk: 'normal' },
    });
    await engine.approveRequest(r.id);
    const sig = (await p) as { signatureBase64: string; pubKey: string };
    expect(
      verifyAdr036({
        address: addr('alice'),
        pubKey: sig.pubKey,
        data: message,
        signatureBase64: sig.signatureBase64,
      }),
    ).toBe(true);
  });

  it('signArbitrary: a Domain of another site is danger', async () => {
    const { buildSignInMessage } = await import('@degen/sdk/auth');
    const { engine } = await connected();
    const message = buildSignInMessage({
      host: 'scan.degen.example',
      address: addr('alice'),
      nonce: 'n0nce-12345',
      issued: new Date().toISOString(),
    });
    const p = engine
      .handleProviderRequest(DAPP, 'signArbitrary', { data: message })
      .catch((e: unknown) => e);
    await tick();
    const r = (await engine.getState()).requests[0]!;
    expect(r.payload).toMatchObject({ kind: 'arbitrary', assessment: { risk: 'danger' } });
    await expect(engine.approveRequest(r.id)).rejects.toThrow(/Tick the box/);
    await engine.rejectRequest(r.id);
    await p;
  });

  it('signing needs an unlocked wallet; revoking a site drops its requests with 4100', async () => {
    const { engine, events } = await connected();
    await engine.lock();
    const p = engine
      .handleProviderRequest(DAPP, 'signArbitrary', { data: 'hello' })
      .catch((e: unknown) => e);
    await tick();
    const r = (await engine.getState()).requests[0]!;
    await expect(engine.approveRequest(r.id)).rejects.toThrow(/Unlock/);
    await engine.revokeSite(DAPP);
    expect(await p).toMatchObject({ code: PROVIDER_ERROR_CODES.UNAUTHORIZED });
    expect(events.at(-1)).toMatchObject({ event: 'disconnect', origins: [DAPP] });
    await expect(
      engine.handleProviderRequest(DAPP, 'signArbitrary', { data: 'hello' }),
    ).rejects.toMatchObject({ code: 4100 });
  });

  it('chainChanged goes to connected origins when the network changes', async () => {
    const { engine, events } = await connected();
    await engine.updateSettings({ env: 'devnet' });
    expect(events.at(-1)).toMatchObject({
      event: 'chainChanged',
      payload: { chainId: 'degen-devnet-1' },
      origins: [DAPP],
    });
    expect((await engine.getState()).network.chainId).toBe('degen-devnet-1');
  });
});

describe('WalletEngine: wallet transactions', () => {
  it('prepares with the wallet memo tag and executes', async () => {
    const { engine, chain } = await created();
    const tx = await engine.prepareTx({
      msgs: [
        {
          typeUrl: '/cosmos.bank.v1beta1.MsgSend',
          value: {
            fromAddress: addr('alice'),
            toAddress: addr('bob'),
            amount: [{ denom: 'udegen', amount: '7' }],
          },
        },
      ],
      memo: 'gm',
    });
    expect(tx.memo).toBe('degen:app=wallet;v=1 | gm');
    const out = await engine.executeTx(tx.id);
    expect(out).toMatchObject({ code: 0, height: 42 });
    expect(TxBody.decode(chain.rawTx().bodyBytes).memo).toBe('degen:app=wallet;v=1 | gm');
    await expect(engine.executeTx(tx.id)).rejects.toThrow(/expired/);
  });
});

describe('secrets never reach logs or error messages (P08 §6)', () => {
  it('runs the main flows with console spies and checks every message', async () => {
    const logged: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) =>
      vi.spyOn(console, k).mockImplementation((...args: unknown[]) => {
        logged.push(
          args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a))).join(' '),
        );
      }),
    );
    const errors: string[] = [];
    const grab = async (p: Promise<unknown>) =>
      p.catch((e: unknown) =>
        errors.push(e instanceof Error ? `${e.message} ${e.stack}` : String(e)),
      );
    const { engine } = await connected();
    await grab(engine.unlock('wrong password 1'));
    await grab(
      engine.importAccount({ secret: { kind: 'mnemonic', mnemonic: ALICE }, password: PASSWORD }),
    );
    await grab(
      engine.importAccount({
        secret: { kind: 'mnemonic', mnemonic: `${BOB} extra` },
        password: PASSWORD,
      }),
    );
    await grab(
      engine.importAccount({
        secret: { kind: 'privateKey', privateKey: 'zz'.repeat(32) },
        password: PASSWORD,
      }),
    );
    await grab(
      engine.createWallet({ secret: { kind: 'mnemonic', mnemonic: ALICE }, password: PASSWORD }),
    );
    await grab(engine.revealSecret('missing', PASSWORD));
    const view = JSON.stringify(await engine.getState());
    spies.forEach((s) => s.mockRestore());
    const haystack = [...logged, ...errors, view].join('\n');
    expect(errors.length).toBeGreaterThan(3);
    for (const phrase of [ALICE, BOB]) {
      const words = phrase.split(' ');
      for (let i = 0; i + 3 <= words.length; i++) {
        expect(haystack).not.toContain(words.slice(i, i + 3).join(' '));
      }
    }
  });
});
