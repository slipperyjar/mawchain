/**
 * `window.degen` end to end without a browser: inpage provider → content relay → background
 * ProviderHost → WalletEngine, over a fake window (postMessage with source/origin) and in-memory
 * runtime ports that carry the sender the way Chrome does.
 */
import { describe, expect, it, vi } from 'vitest';
import { WalletEngine } from '../src/engine.ts';
import { MemoryStore } from '../src/storage.ts';
import { createProvider, windowTransport } from '../src/provider/inpage.ts';
import { startContentRelay } from '../src/provider/content.ts';
import { CONTENT_TARGET, INPAGE_TARGET, PROVIDER_PORT } from '../src/provider/protocol.ts';
import { ProviderHost, originOfSender } from '../src/extension/provider-host.ts';
import { portPair, type PortLike, type PortSender } from '../src/extension/ports.ts';
import { ALICE, FAST_KDF, FakeChain, ManualScheduler, PASSWORD, tick } from './helpers.ts';
import fixture from './fixtures/degend-keys.json' with { type: 'json' };

const alice0 = fixture.cases.find((c) => c.name === 'alice' && c.index === 0)!.address;
const DAPP = 'https://pump.degen.example';
const OTHER = 'https://other.example';

/** The parts of `Window` the provider and the relay touch. */
class FakeWindow extends EventTarget {
  readonly location: { origin: string };
  readonly sent: unknown[] = [];
  constructor(origin: string) {
    super();
    this.location = { origin };
  }
  postMessage(data: unknown, targetOrigin: string): void {
    if (targetOrigin !== '*' && targetOrigin !== this.location.origin) return;
    this.sent.push(data);
    this.deliver(structuredClone(data), this.location.origin, this);
  }
  /** Dispatches a message event as if it came from `source` at `origin`. */
  deliver(data: unknown, origin: string, source: unknown): void {
    const ev = new Event('message');
    Object.defineProperties(ev, {
      data: { value: data },
      origin: { value: origin },
      source: { value: source },
    });
    setTimeout(() => this.dispatchEvent(ev), 0);
  }
}

function setupEngine() {
  const chain = new FakeChain();
  let host: ProviderHost | null = null;
  const engine = new WalletEngine({
    store: new MemoryStore(),
    scheduler: new ManualScheduler(),
    kdf: FAST_KDF,
    clientFactory: () => chain.client(),
    onProviderEvent: (event, payload, origins) => host?.emit(event, payload, origins),
  });
  host = new ProviderHost(engine);
  return { engine, host, chain };
}

/** One page (top frame) with the inpage provider and the relay wired to the host. */
function openPage(
  host: ProviderHost,
  origin: string,
  sender: PortSender = { frameId: 0, origin, url: `${origin}/` },
) {
  const win = new FakeWindow(origin);
  const ports: PortLike[] = [];
  const stop = startContentRelay({
    win: win as unknown as Window,
    heartbeatMs: 0,
    connect: () => {
      const [content, background] = portPair(PROVIDER_PORT, sender);
      host.attach(background);
      ports.push(content);
      return content;
    },
  });
  const provider = createProvider(windowTransport(win as unknown as Window), '0.1.0');
  return { win, provider, ports, stop };
}

async function approveFirst(engine: WalletEngine) {
  await vi.waitFor(async () => {
    if ((await engine.getState()).requests.length === 0) throw new Error('no request yet');
  });
  const view = await engine.getState();
  await engine.approveRequest(view.requests[0]!.id);
}

async function walletWithAlice() {
  const s = setupEngine();
  await s.engine.createWallet({
    secret: { kind: 'mnemonic', mnemonic: ALICE },
    password: PASSWORD,
  });
  s.chain.fund(alice0);
  return s;
}

describe('provider over content relay and background host', () => {
  it('refuses signing before connect with 4100 and returns null accounts', async () => {
    const { host } = await walletWithAlice();
    const page = openPage(host, DAPP);
    expect(await page.provider.getAccount()).toBeNull();
    await expect(page.provider.signArbitrary({ data: 'hi' } as never)).rejects.toMatchObject({
      code: 4100,
    });
    page.stop();
  });

  it('connects after approval, with the origin taken from the port sender', async () => {
    const { engine, host } = await walletWithAlice();
    const page = openPage(host, DAPP);
    const connecting = page.provider.connect();
    await approveFirst(engine);
    const account = await connecting;
    expect(account).toMatchObject({ address: alice0 });
    const view = await engine.getState();
    expect(view.sites.map((s) => s.origin)).toEqual([DAPP]);
    expect(host.openOrigins()).toEqual([DAPP]);
    expect(await page.provider.getAccount()).toMatchObject({ address: alice0 });
    page.stop();
  });

  it('a rejected approval reaches the page as 4001', async () => {
    const { engine, host } = await walletWithAlice();
    const page = openPage(host, DAPP);
    const connecting = page.provider.connect();
    await vi.waitFor(async () => {
      if ((await engine.getState()).requests.length === 0) throw new Error('no request yet');
    });
    await engine.rejectRequest((await engine.getState()).requests[0]!.id);
    await expect(connecting).rejects.toMatchObject({ code: 4001 });
    page.stop();
  });

  it('sends events only to pages of connected origins', async () => {
    const { engine, host } = await walletWithAlice();
    const dapp = openPage(host, DAPP);
    const other = openPage(host, OTHER);
    const connecting = dapp.provider.connect();
    await approveFirst(engine);
    await connecting;
    // Open the other page's port too, so it would be able to receive events.
    expect(await other.provider.getAccount()).toBeNull();

    const seenDapp: unknown[] = [];
    const seenOther: unknown[] = [];
    dapp.provider.on('accountChanged', (p) => seenDapp.push(p));
    other.provider.on('accountChanged', (p) => seenOther.push(p));
    await engine.addAccount({});
    await vi.waitFor(() => expect(seenDapp).toHaveLength(1));
    await tick();
    expect(seenOther).toHaveLength(0);

    const disconnected = vi.fn();
    dapp.provider.on('disconnect', disconnected);
    await engine.revokeSite(DAPP);
    await vi.waitFor(() => expect(disconnected).toHaveBeenCalledTimes(1));
    dapp.stop();
    other.stop();
  });

  it('the page cannot claim another origin in the message body', async () => {
    const { engine, host } = await walletWithAlice();
    const page = openPage(host, OTHER);
    const connecting = page.provider.connect({ origin: DAPP } as never);
    await vi.waitFor(async () => {
      if ((await engine.getState()).requests.length === 0) throw new Error('no request yet');
    });
    expect((await engine.getState()).requests[0]!.origin).toBe(OTHER);
    await engine.rejectRequest((await engine.getState()).requests[0]!.id);
    await expect(connecting).rejects.toMatchObject({ code: 4001 });
    page.stop();
  });

  it('the host drops ports of iframes, extension pages and non-http senders', () => {
    const { host } = setupEngine();
    expect(originOfSender({ frameId: 0, origin: DAPP })).toBe(DAPP);
    expect(originOfSender({ frameId: 0, url: `${DAPP}/coin/1` })).toBe(DAPP);
    expect(originOfSender({ frameId: 3, origin: DAPP })).toBeNull();
    expect(originOfSender({ frameId: 0, origin: 'chrome-extension://abc' })).toBeNull();
    expect(originOfSender({ frameId: 0, url: 'file:///etc/passwd' })).toBeNull();
    expect(originOfSender(undefined)).toBeNull();

    const [, background] = portPair(PROVIDER_PORT, { frameId: 2, origin: DAPP });
    const disconnect = vi.spyOn(background, 'disconnect');
    expect(host.attach(background)).toBe(false);
    expect(disconnect).toHaveBeenCalled();
    expect(host.openOrigins()).toEqual([]);
  });

  it('the relay ignores messages from other windows, other origins and other channels', async () => {
    const { host } = await walletWithAlice();
    const connect = vi.fn(() => {
      const [content, background] = portPair(PROVIDER_PORT, { frameId: 0, origin: DAPP });
      host.attach(background);
      return content;
    });
    const win = new FakeWindow(DAPP);
    const stop = startContentRelay({ win: win as unknown as Window, connect, heartbeatMs: 0 });
    const req = (channel: string, id: string) => ({
      target: CONTENT_TARGET,
      channel,
      id,
      method: 'getAccount',
    });

    win.deliver(req('chan-a', 'x1'), DAPP, {}); // another window (iframe)
    win.deliver(req('chan-a', 'x2'), OTHER, win); // wrong origin
    win.deliver({ ...req('chan-a', 'x3'), target: 'something-else' }, DAPP, win); // wrong tag
    await tick();
    await new Promise((r) => setTimeout(r, 5));
    expect(connect).not.toHaveBeenCalled();

    win.deliver(req('chan-a', 'ok'), DAPP, win); // first valid message pins the channel
    await new Promise((r) => setTimeout(r, 5));
    expect(connect).toHaveBeenCalledTimes(1);
    win.deliver(req('chan-b', 'hijack'), DAPP, win);
    await vi.waitFor(() =>
      expect(win.sent).toContainEqual(
        expect.objectContaining({ target: INPAGE_TARGET, channel: 'chan-a', id: 'ok' }),
      ),
    );
    await new Promise((r) => setTimeout(r, 5));
    expect(win.sent.some((m) => (m as { id?: string }).id === 'hijack')).toBe(false);
    expect(win.sent.some((m) => (m as { channel?: string }).channel === 'chan-b')).toBe(false);
    stop();
  });

  it('oversized params are refused before they reach the background', async () => {
    const { host } = await walletWithAlice();
    const page = openPage(host, DAPP);
    await expect(
      page.provider.signArbitrary({ data: 'x'.repeat(300 * 1024) } as never),
    ).rejects.toMatchObject({
      code: -32602,
    });
    expect(page.ports).toHaveLength(0);
    page.stop();
  });

  it('pending calls fail with 4900 when the background goes away', async () => {
    const { engine, host } = await walletWithAlice();
    const page = openPage(host, DAPP);
    const connecting = page.provider.connect();
    await vi.waitFor(async () => {
      if ((await engine.getState()).requests.length === 0) throw new Error('no request yet');
    });
    page.ports[0]!.disconnect();
    await expect(connecting).rejects.toMatchObject({ code: 4900 });
    page.stop();
  });
});
