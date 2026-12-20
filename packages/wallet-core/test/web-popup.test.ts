/**
 * Web wallet popup provider end to end: the SDK dApp side (`createWebWalletProvider`) talks to the
 * wallet side (`createPopupBridge` + WalletEngine) over two fake windows that stamp every message
 * with the sender's origin and window, like browsers do.
 */
import { describe, expect, it, vi } from 'vitest';
import { createWebWalletProvider } from '@degen/sdk/wallet';
import { WalletEngine } from '../src/engine.ts';
import { MemoryStore } from '../src/storage.ts';
import { createPopupBridge, parseConnectOrigin } from '../src/web/popup-bridge.ts';
import { WEB_WALLET_PROTOCOL } from '../src/provider/protocol.ts';
import { ALICE, FAST_KDF, FakeChain, ManualScheduler, PASSWORD, tick } from './helpers.ts';
import fixture from './fixtures/degend-keys.json' with { type: 'json' };

const alice0 = fixture.cases.find((c) => c.name === 'alice' && c.index === 0)!.address;
const DAPP = 'https://pump.degen.example';
const WALLET = 'https://wallet.degen.example';

class LinkedWindow extends EventTarget {
  readonly location: { origin: string; search: string };
  /** The window that holds a reference to this one (the only one able to post to it). */
  peer: LinkedWindow | null = null;
  opener: LinkedWindow | null = null;
  closed = false;
  opened: string[] = [];
  popup: LinkedWindow | null = null;

  constructor(origin: string) {
    super();
    this.location = { origin, search: '' };
  }

  postMessage(data: unknown, targetOrigin: string): void {
    if (this.closed || !this.peer) return;
    // Browsers drop messages whose targetOrigin does not match the receiver.
    if (targetOrigin !== '*' && targetOrigin !== this.location.origin) return;
    this.deliver(structuredClone(data), this.peer.location.origin, this.peer);
  }

  deliver(data: unknown, origin: string, source: unknown): void {
    const ev = new Event('message');
    Object.defineProperties(ev, {
      data: { value: data },
      origin: { value: origin },
      source: { value: source },
    });
    setTimeout(() => this.dispatchEvent(ev), 0);
  }

  open(url: string): LinkedWindow | null {
    this.opened.push(url);
    const u = new URL(url);
    const w = new LinkedWindow(u.origin);
    w.location.search = u.search;
    w.opener = this;
    w.peer = this;
    this.peer = w;
    this.popup = w;
    return w;
  }

  focus(): void {}
}

function walletInPopup(popup: LinkedWindow) {
  const origin = parseConnectOrigin(popup.location.search);
  if (!origin) throw new Error('bad origin');
  const bridge = createPopupBridge({ origin, win: popup as unknown as Window });
  const chain = new FakeChain();
  const engine = new WalletEngine({
    store: new MemoryStore(),
    scheduler: new ManualScheduler(),
    kdf: FAST_KDF,
    clientFactory: () => chain.client(),
    onProviderEvent: (event, payload, origins) => bridge.emit(event, payload, origins),
  });
  return { engine, bridge, chain, origin };
}

async function firstRequest(engine: WalletEngine) {
  await vi.waitFor(async () => {
    if ((await engine.getState()).requests.length === 0) throw new Error('no request yet');
  });
  return (await engine.getState()).requests[0]!;
}

describe('parseConnectOrigin', () => {
  it('accepts exact http(s) origins only', () => {
    expect(parseConnectOrigin('?origin=https%3A%2F%2Fpump.degen.example')).toBe(DAPP);
    expect(parseConnectOrigin('?origin=https://pump.degen.example/')).toBe(DAPP);
    expect(parseConnectOrigin('?origin=http://localhost:4173')).toBe('http://localhost:4173');
    expect(parseConnectOrigin('?origin=https://pump.degen.example/coin/1')).toBeNull();
    expect(parseConnectOrigin('?origin=javascript:alert(1)')).toBeNull();
    expect(parseConnectOrigin('?origin=chrome-extension://abc')).toBeNull();
    expect(parseConnectOrigin('?origin=')).toBeNull();
    expect(parseConnectOrigin('')).toBeNull();
  });
});

describe('web wallet popup provider', () => {
  it('opens the wallet, waits for onboarding, connects and forwards events', async () => {
    const dapp = new LinkedWindow(DAPP);
    const provider = createWebWalletProvider({
      win: dapp as unknown as Window,
      walletUrl: WALLET,
      closePollMs: 10,
    });
    const connecting = provider.connect();
    expect(dapp.opened).toEqual([`${WALLET}/connect?origin=${encodeURIComponent(DAPP)}`]);

    const { engine, bridge } = walletInPopup(dapp.popup!);
    expect(bridge.start(engine)).toBe(true);
    await tick();
    // No wallet yet: the popup is onboarding and has not said ready, so nothing was asked.
    expect((await engine.getState()).requests).toHaveLength(0);

    await engine.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    const req = await firstRequest(engine);
    expect(req.origin).toBe(DAPP);
    expect(req.payload.kind).toBe('connect');
    await engine.approveRequest(req.id);
    expect(await connecting).toMatchObject({ address: alice0 });
    expect(await provider.getAccount()).toMatchObject({ address: alice0 });

    const changed = vi.fn();
    provider.on('accountChanged', changed);
    await engine.addAccount({});
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    bridge.stop();
  });

  it('answers with provider error codes', async () => {
    const dapp = new LinkedWindow(DAPP);
    const provider = createWebWalletProvider({
      win: dapp as unknown as Window,
      walletUrl: WALLET,
      closePollMs: 10,
    });
    const signing = provider.signArbitrary({ signer: alice0, data: 'gm' } as never);
    const { engine, bridge } = walletInPopup(dapp.popup!);
    await engine.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    bridge.start(engine);
    await expect(signing).rejects.toMatchObject({ code: 4100 });
    bridge.stop();
  });

  it('ignores requests from other origins and other windows', async () => {
    const dapp = new LinkedWindow(DAPP);
    const popup = dapp.open(`${WALLET}/connect?origin=${encodeURIComponent(DAPP)}`)!;
    const { engine, bridge } = walletInPopup(popup);
    await engine.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    bridge.start(engine);
    const msg = {
      protocol: WEB_WALLET_PROTOCOL,
      v: 1,
      type: 'request',
      id: 'r1',
      method: 'connect',
      params: {},
    };
    popup.deliver(msg, 'https://evil.example', dapp); // right window, wrong origin
    popup.deliver(msg, DAPP, new LinkedWindow(DAPP)); // right origin, another window
    popup.deliver({ ...msg, protocol: 'other' }, DAPP, dapp); // not our protocol
    await new Promise((r) => setTimeout(r, 20));
    expect((await engine.getState()).requests).toHaveLength(0);

    popup.deliver(msg, DAPP, dapp);
    expect((await firstRequest(engine)).origin).toBe(DAPP);
    bridge.stop();
  });

  it('posts answers to the exact dApp origin only', async () => {
    const dapp = new LinkedWindow(DAPP);
    const popup = dapp.open(`${WALLET}/connect?origin=${encodeURIComponent(DAPP)}`)!;
    // The opener navigated away to another origin: answers must not reach it.
    const navigated = new LinkedWindow('https://evil.example');
    const received: unknown[] = [];
    navigated.addEventListener('message', (ev) => received.push((ev as MessageEvent).data));
    popup.opener = navigated;
    navigated.peer = popup;
    const { engine, bridge } = walletInPopup(popup);
    await engine.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    bridge.start(engine);
    await new Promise((r) => setTimeout(r, 20));
    expect(received).toHaveLength(0);
    bridge.stop();
  });

  it('rejects pending calls with 4900 when the user closes the popup', async () => {
    const dapp = new LinkedWindow(DAPP);
    const provider = createWebWalletProvider({
      win: dapp as unknown as Window,
      walletUrl: WALLET,
      closePollMs: 10,
    });
    const connecting = provider.connect();
    const { engine, bridge } = walletInPopup(dapp.popup!);
    await engine.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    bridge.start(engine);
    await firstRequest(engine);
    dapp.popup!.closed = true;
    await expect(connecting).rejects.toMatchObject({ code: 4900 });
    bridge.stop();
  });

  it('does not start without an opener', () => {
    const lonely = new LinkedWindow(WALLET);
    const bridge = createPopupBridge({ origin: DAPP, win: lonely as unknown as Window });
    const engine = new WalletEngine({
      store: new MemoryStore(),
      scheduler: new ManualScheduler(),
      kdf: FAST_KDF,
      clientFactory: () => new FakeChain().client(),
    });
    expect(bridge.start(engine)).toBe(false);
  });
});
