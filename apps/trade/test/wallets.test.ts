import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DegenClient } from '@degen/sdk';
import { TradingWallets } from '../src/trade/wallets';
import { AutoLock } from '../src/vault/autolock';
import { MemoryStore } from '../src/vault/kv';
import { TradingVault } from '../src/vault/vault';

const PW = 'correct horse battery';
const client = {} as DegenClient;

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

describe('auto-lock', () => {
  it('locks after the idle time and restarts on activity', () => {
    let now = 0;
    const onLock = vi.fn();
    const a = new AutoLock({ timeoutMs: 1000, onLock, now: () => now, checkEveryMs: 100 });
    a.start();
    now = 900;
    a.touch();
    now = 1800;
    expect(a.check()).toBe(false);
    expect(a.remainingMs()).toBe(100);
    now = 1900;
    expect(a.check()).toBe(true);
    expect(onLock).toHaveBeenCalledTimes(1);
    expect(a.running).toBe(false);
    // activity after the lock does not reopen anything
    a.touch();
    expect(onLock).toHaveBeenCalledTimes(1);
  });
});

describe('trading wallets session', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () =>
    new TradingWallets(new TradingVault(new MemoryStore(), { iterations: 100_000 }), {
      client,
      storage: memoryStorage(),
    });

  it('opens the session on create, locks on demand and unlocks with the password', async () => {
    const w = make();
    await w.init();
    expect(w.get().status).toBe('empty');
    const meta = await w.create('One', PW);
    expect(w.get().status).toBe('unlocked');
    expect(w.get().activeId).toBe(meta.id);
    expect(w.selected().map((x) => x.address)).toEqual([meta.address]);
    w.lock();
    expect(w.get().status).toBe('locked');
    expect(w.selected()).toEqual([]);
    expect(w.all()).toEqual([]);
    await expect(w.unlock('bad password')).rejects.toThrow('Wrong password');
    await w.unlock(PW);
    expect(w.selected()).toHaveLength(1);
  });

  it('auto-locks after the chosen idle minutes', async () => {
    const w = make();
    await w.init();
    await w.create('One', PW);
    w.setAutolockMin(5);
    vi.advanceTimersByTime(4 * 60_000);
    w.touch();
    vi.advanceTimersByTime(4 * 60_000);
    expect(w.get().status).toBe('unlocked');
    vi.advanceTimersByTime(2 * 60_000);
    expect(w.get().status).toBe('locked');
  });

  it('splits the selection in multi-wallet mode and keeps at least one wallet', async () => {
    const w = make();
    await w.init();
    const a = await w.create('A', PW);
    const b = await w.create('B', PW);
    w.setMulti(true);
    expect(w.get().multiIds).toEqual([a.id]);
    w.toggleMultiId(b.id);
    expect(w.selected().map((x) => x.meta.id)).toEqual([a.id, b.id]);
    w.toggleMultiId(a.id);
    w.toggleMultiId(b.id); // the last one stays
    expect(w.selected().map((x) => x.meta.id)).toEqual([b.id]);
  });
});
