/**
 * Extension plumbing without a browser: the UI ⇄ background port RPC, the sealed session in
 * `storage.session`, and alarm-based auto-lock.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalletEngine } from '../src/engine.ts';
import { MemoryStore } from '../src/storage.ts';
import {
  AUTO_LOCK_ALARM,
  AlarmScheduler,
  ChromeStorageStore,
  IndexedDbKeyHolder,
  MemoryKeyHolder,
  SealedSessionStore,
  type StorageAreaLike,
} from '../src/extension/stores.ts';
import { RemoteError, UI_PORT, createRuntimeBackend, serveUiPort } from '../src/extension/rpc.ts';
import { portPair, type PortLike } from '../src/extension/ports.ts';
import type { WalletView } from '../src/backend.ts';
import { ALICE, FAST_KDF, FakeChain, ManualScheduler, PASSWORD, tick } from './helpers.ts';

class MemoryArea implements StorageAreaLike {
  readonly data = new Map<string, unknown>();
  async get(key: string) {
    return this.data.has(key) ? { [key]: structuredClone(this.data.get(key)) } : {};
  }
  async set(items: Record<string, unknown>) {
    for (const [k, v] of Object.entries(items)) this.data.set(k, structuredClone(v));
  }
  async remove(key: string) {
    this.data.delete(key);
  }
  dump(): string {
    return JSON.stringify([...this.data.entries()]);
  }
}

const SECRET = new TextEncoder().encode(ALICE);
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

afterEach(() => {
  vi.useRealTimers();
});

describe('SealedSessionStore', () => {
  it('round-trips secrets without plaintext in storage.session', async () => {
    const area = new MemoryArea();
    const store = new SealedSessionStore(area, new MemoryKeyHolder());
    await store.save(SECRET, { autoLockAt: 1_700_000_000_000 });
    const dump = area.dump();
    expect(dump).not.toContain('staff');
    expect(dump).not.toContain(b64(SECRET).slice(0, 24));
    const loaded = await store.load();
    expect(loaded?.autoLockAt).toBe(1_700_000_000_000);
    expect(new TextDecoder().decode(loaded!.secrets)).toBe(ALICE);
  });

  it('keeps the wrapping key non-extractable in IndexedDB', async () => {
    const holder = new IndexedDbKeyHolder();
    const key = await holder.get();
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    const store = new SealedSessionStore(new MemoryArea(), holder);
    await store.save(SECRET, { autoLockAt: 5 });
    // A new holder over the same database (a restarted worker) still opens the session.
    const again = new SealedSessionStore(
      (store as unknown as { area: MemoryArea }).area,
      new IndexedDbKeyHolder(),
    );
    expect(new TextDecoder().decode((await again.load())!.secrets)).toBe(ALICE);
  });

  it('binds autoLockAt to the ciphertext: a tampered deadline drops the session', async () => {
    const area = new MemoryArea();
    const store = new SealedSessionStore(area, new MemoryKeyHolder());
    await store.save(SECRET, { autoLockAt: 1000 });
    const sealed = area.data.get('degen-wallet:session') as { autoLockAt: number };
    area.data.set('degen-wallet:session', { ...sealed, autoLockAt: Number.MAX_SAFE_INTEGER });
    expect(await store.load()).toBeNull();
    expect(area.data.size).toBe(0);
  });

  it('clear rotates the key, so an old copy of the blob is useless', async () => {
    const area = new MemoryArea();
    const store = new SealedSessionStore(area, new MemoryKeyHolder());
    await store.save(SECRET, { autoLockAt: 1 });
    const copy = structuredClone(area.data.get('degen-wallet:session'));
    await store.clear();
    expect(await store.load()).toBeNull();
    area.data.set('degen-wallet:session', copy);
    expect(await store.load()).toBeNull();
  });

  it('ignores malformed blobs', async () => {
    const area = new MemoryArea();
    const store = new SealedSessionStore(area, new MemoryKeyHolder());
    area.data.set('degen-wallet:session', { v: 2, iv: 'x', ct: 'y', autoLockAt: 1 });
    expect(await store.load()).toBeNull();
    area.data.set('degen-wallet:session', 'garbage');
    expect(await store.load()).toBeNull();
  });
});

describe('ChromeStorageStore', () => {
  it('stores plain JSON data only', async () => {
    const area = new MemoryArea();
    const store = new ChromeStorageStore(area);
    await store.set('k', { a: 1, d: new Date(0), skip: undefined });
    expect(await store.get('k')).toEqual({ a: 1, d: '1970-01-01T00:00:00.000Z' });
    await store.remove('k');
    expect(await store.get('k')).toBeUndefined();
  });
});

describe('AlarmScheduler', () => {
  it('sets a chrome alarm and an in-memory timer, and clears both', () => {
    vi.useFakeTimers({ now: 1_000 });
    const created: Array<{ name: string; when: number }> = [];
    const cleared: string[] = [];
    const scheduler = new AlarmScheduler({
      create: (name, info) => void created.push({ name, when: info.when }),
      clear: (name) => void cleared.push(name),
    });
    const cb = vi.fn();
    scheduler.schedule(61_000, cb);
    expect(created).toEqual([{ name: AUTO_LOCK_ALARM, when: 61_000 }]);
    vi.advanceTimersByTime(59_999);
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(cb).toHaveBeenCalledTimes(1);
    scheduler.schedule(200_000, cb);
    scheduler.cancel();
    vi.advanceTimersByTime(500_000);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cleared.filter((n) => n === AUTO_LOCK_ALARM).length).toBeGreaterThanOrEqual(2);
  });
});

describe('UI port RPC', () => {
  function wire() {
    const chain = new FakeChain();
    const engine = new WalletEngine({
      store: new MemoryStore(),
      scheduler: new ManualScheduler(),
      kdf: FAST_KDF,
      clientFactory: () => chain.client(),
    });
    const uiPorts: PortLike[] = [];
    const bgPorts: PortLike[] = [];
    const connect = () => {
      const [ui, bg] = portPair(UI_PORT, { id: 'ext', url: 'chrome-extension://ext/popup.html' });
      serveUiPort(bg, engine);
      uiPorts.push(ui);
      bgPorts.push(bg);
      return ui;
    };
    const backend = createRuntimeBackend(connect, 0);
    return { engine, backend, uiPorts, bgPorts };
  }

  it('forwards calls and pushes new views', async () => {
    const { backend } = wire();
    expect((await backend.getState()).status).toBe('empty');
    const views: WalletView[] = [];
    backend.subscribe((v) => views.push(v));
    await backend.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    await vi.waitFor(() => expect(views.at(-1)?.status).toBe('unlocked'));
    await backend.lock();
    await vi.waitFor(() => expect(views.at(-1)?.status).toBe('locked'));
    backend.close();
  });

  it('returns engine errors as RemoteError', async () => {
    const { backend } = wire();
    await backend.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    await backend.lock();
    const err = await backend.unlock('wrong wrong wrong').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RemoteError);
    expect((err as Error).message).toMatch(/Wrong password/);
    backend.close();
  });

  it('only answers known backend methods', async () => {
    const { backend, uiPorts } = wire();
    await backend.getState();
    const answers: unknown[] = [];
    uiPorts[0]!.onMessage.addListener((m) => answers.push(m));
    for (const method of ['constructor', '__proto__', 'subscribe', 'opts', 'record']) {
      uiPorts[0]!.postMessage({ type: 'call', id: method, method, args: [] });
    }
    uiPorts[0]!.postMessage({ type: 'call', id: 'bad-args', method: 'getState', args: 'nope' });
    await tick();
    await tick();
    expect(answers.filter((m) => (m as { type: string }).type !== 'state')).toEqual([]);
    backend.close();
  });

  it('fails pending calls on disconnect and reconnects for live views', async () => {
    const { backend, engine, uiPorts } = wire();
    await engine.createWallet({
      secret: { kind: 'mnemonic', mnemonic: ALICE },
      password: PASSWORD,
    });
    const views: WalletView[] = [];
    backend.subscribe((v) => views.push(v));
    await backend.getState();
    // The worker restarts while a call is in flight.
    const slow = backend.unlock(PASSWORD);
    uiPorts[0]!.disconnect();
    await expect(slow).rejects.toMatchObject({ code: 'DISCONNECTED' });
    await vi.waitFor(() => expect(uiPorts.length).toBe(2), { timeout: 2_000 });
    await vi.waitFor(() => expect(views.length).toBeGreaterThan(0));
    await engine.lock();
    await vi.waitFor(() => expect(views.at(-1)?.status).toBe('locked'));
    backend.close();
    await expect(backend.getState()).rejects.toThrow(/closed/);
  });
});
