import { bridgeV1 } from '@degen/proto-ts';
import { describe, expect, it } from 'vitest';
import {
  backoffMs,
  monitorOnce,
  newRelayState,
  reconcileOnce,
  relayOnce,
  retryRejectionsOnce,
  signOnce,
  watchOnce,
} from '../src/loops.ts';
import { FakeChain, FakeDegen, MemoryStore, asStore, deps, outbound } from './helpers.ts';

const SIGNED = bridgeV1.OutboundStatus.OUTBOUND_STATUS_SIGNED;
const REQUESTED = bridgeV1.OutboundStatus.OUTBOUND_STATUS_REQUESTED;

const dep = (n: number) => ({
  chain: 'evm-local',
  originTxId: `0x${n.toString(16).padStart(64, '0')}`,
  eventIndex: n,
  originAsset: '0x0000000000000000000000000000000000000000',
  amount: 10n ** 18n,
  recipient: 'maw1vewsdxxmeraett7ztsaym88jsrv85kzm09u76l',
  nonce: BigInt(n),
});

describe('watch', () => {
  it('votes each deposit once and moves the cursor batch by batch', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    chain.deposits = [dep(1), dep(2), dep(3)];
    const store = new MemoryStore();
    const d = deps(degen, [chain], store);
    expect(await watchOnce(d, chain)).toBe(2);
    expect(store.cursors.get('evm-local:deposits')).toBe('2');
    expect(await watchOnce(d, chain)).toBe(1);
    expect(await watchOnce(d, chain)).toBe(0);
    expect(degen.submitted.map((x) => x.nonce)).toEqual([1n, 2n, 3n]);
    // A restart from an older cursor (or a second scan of the same range) does not vote twice.
    store.cursors.set('evm-local:deposits', '0');
    await watchOnce(d, chain);
    expect(degen.submitted).toHaveLength(3);
  });

  it('keeps the cursor while the bridge is paused', async () => {
    const degen = new FakeDegen();
    degen.transient = true;
    const chain = new FakeChain('evm-local');
    chain.deposits = [dep(1)];
    const store = new MemoryStore();
    await expect(watchOnce(deps(degen, [chain], store), chain)).rejects.toThrow('ErrBridgePaused');
    expect(store.cursors.has('evm-local:deposits')).toBe(false);
    degen.transient = false;
    expect(await watchOnce(deps(degen, [chain], store), chain)).toBe(1);
  });

  it('parks refused deposits, moves on, and retries them later', async () => {
    const degen = new FakeDegen();
    degen.rejectWith = 'ErrUnknownAsset';
    const chain = new FakeChain('evm-local');
    chain.deposits = [dep(1), dep(2)];
    const store = new MemoryStore();
    const d = deps(degen, [chain], store);
    await watchOnce(d, chain);
    expect(store.cursors.get('evm-local:deposits')).toBe('2');
    expect(store.rejected.size).toBe(2);
    await retryRejectionsOnce(d);
    expect([...store.rejected.values()].map((r) => r.attempts)).toEqual([2, 2]);
    degen.rejectWith = null;
    await retryRejectionsOnce(d);
    expect(store.rejected.size).toBe(0);
    expect(degen.submitted).toHaveLength(2);
  });
});

describe('sign', () => {
  it('signs only requested withdrawals whose payload matches, once', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    const o1 = outbound(1n, 'evm-local', REQUESTED);
    const o2 = outbound(2n, 'evm-local', REQUESTED);
    const o3 = outbound(3n, 'other', REQUESTED);
    for (const o of [o1, o2, o3]) degen.outbounds.set(BigInt(o.id), o);
    degen.payloads.set(
      1n,
      chain.releasePayload({
        id: 1n,
        chain: 'evm-local',
        asset: '0xTOKEN',
        recipient: '0xRECIPIENT',
        amount: 5n,
      }),
    );
    // The chain claims another payload for #2: never sign it.
    degen.payloads.set(2n, new TextEncoder().encode('forged'));
    const d = deps(degen, [chain]);
    expect(await signOnce(d, chain)).toBe(1);
    expect(degen.sigs.map((s) => s.id)).toEqual([1n]);
    expect(await signOnce(d, chain)).toBe(0);
    expect((await d.metrics.payloadMismatch.get()).values[0]?.value).toBe(2);
  });
});

describe('relay', () => {
  it('releases signed withdrawals and holds the cursor at the first unsigned one', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    degen.outbounds.set(1n, outbound(1n, 'evm-local', SIGNED));
    degen.outbounds.set(2n, outbound(2n, 'other', SIGNED));
    degen.outbounds.set(3n, outbound(3n, 'evm-local', REQUESTED));
    degen.outbounds.set(4n, outbound(4n, 'evm-local', SIGNED));
    const store = new MemoryStore();
    const d = deps(degen, [chain], store);
    const n = await relayOnce(d, chain, newRelayState(), { index: 0, count: 1, graceMs: 0 });
    expect(n).toBe(2);
    expect(chain.releases.map((r) => r.id)).toEqual([1n, 4n]);
    expect(store.cursors.get('evm-local:relay')).toBe('3');
    degen.outbounds.get(3n)!.status = SIGNED;
    await relayOnce(d, chain, newRelayState(), { index: 0, count: 1, graceMs: 0 });
    expect(chain.releases.map((r) => r.id)).toEqual([1n, 4n, 3n]);
    expect(store.cursors.get('evm-local:relay')).toBe('5');
  });

  it('a fallback relayer waits for the grace period, then releases (primary offline)', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    degen.outbounds.set(1n, outbound(1n, 'evm-local', SIGNED)); // id 1 % 3 = 1: primary is attester #1
    let t = 1_000_000;
    const d = deps(degen, [chain], new MemoryStore(), () => t);
    const state = newRelayState();
    const opts = { index: 0, count: 3, graceMs: 60_000 };
    expect(await relayOnce(d, chain, state, opts)).toBe(0);
    t += 59_000;
    expect(await relayOnce(d, chain, state, opts)).toBe(0);
    t += 2_000;
    expect(await relayOnce(d, chain, state, opts)).toBe(1);
  });

  it('backs off after failures and treats a release by someone else as done', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    chain.failReleases = 2;
    degen.outbounds.set(1n, outbound(1n, 'evm-local', SIGNED));
    let t = 0;
    const store = new MemoryStore();
    const d = deps(degen, [chain], store, () => t);
    const opts = { index: 0, count: 1, graceMs: 0 };
    const state = newRelayState();
    await relayOnce(d, chain, state, opts);
    expect(store.relays.get('1')?.attempts).toBe(1);
    t += 1000; // before the 5 s backoff: no attempt
    await relayOnce(d, chain, state, opts);
    expect(store.relays.get('1')?.attempts).toBe(1);
    t += 5000;
    await relayOnce(d, chain, state, opts);
    expect(store.relays.get('1')?.attempts).toBe(2);
    chain.released.add(1n); // another attester got it through
    t += 20_000;
    await relayOnce(d, chain, state, opts);
    expect(store.relays.get('1')?.done).toBe(true);
    expect(store.cursors.get('evm-local:relay')).toBe('2');
  });

  it('backoff doubles up to 10 minutes', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([5000, 10000, 20000, 40000]);
    expect(backoffMs(30)).toBe(600_000);
  });
});

describe('reconcile', () => {
  const asset = (ta: string, chain = 'evm-local', addr = '0xTOKEN') =>
    bridgeV1.Asset.fromPartial({ originChain: chain, originAddress: addr, ta, symbol: 'USDC' });

  it('is ok while the vault covers the wrapped supply', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    degen.assets = [asset('ta1')];
    degen.supply.set('ta1', 100n);
    chain.vault.set('0xTOKEN', 150n);
    const store = new MemoryStore();
    const r = await reconcileOnce(deps(degen, [chain], store), { autoPause: true });
    expect(r).toEqual({ ok: true, checked: 1, paused: [] });
    expect(store.reconciles[0]).toMatchObject({ supply: 100n, locked: 150n, ok: true });
  });

  it('pauses every side when the supply exceeds the vault', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    const sol = new FakeChain('solana-local');
    degen.assets = [asset('ta1'), asset('ta2', 'solana-local', 'MINT')];
    degen.supply.set('ta1', 101n);
    chain.vault.set('0xTOKEN', 100n);
    degen.supply.set('ta2', 1n);
    sol.vault.set('MINT', 1n);
    const r = await reconcileOnce(deps(degen, [chain, sol]), { autoPause: true });
    expect(r.ok).toBe(false);
    expect(r.paused).toEqual(['degen', 'evm-local', 'solana-local']);
    expect(degen.paused && chain.isPaused && sol.isPaused).toBe(true);
    expect(degen.pauses[0]).toContain('evm-local/USDC');
  });

  it('only reports without AUTO_PAUSE', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    degen.assets = [asset('ta1')];
    degen.supply.set('ta1', 2n);
    const r = await reconcileOnce(deps(degen, [chain]), { autoPause: false });
    expect(r).toMatchObject({ ok: false, paused: [] });
    expect(degen.paused || chain.isPaused).toBe(false);
  });
});

describe('monitor', () => {
  const gauge = async (
    d: ReturnType<typeof deps>,
    name: string,
    labels: Record<string, string>,
  ) => {
    const m = (await d.metrics.registry.getMetricsAsJSON()).find((x) => x.name === name);
    return m?.values.find((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val))
      ?.value;
  };

  it('exports the signing backlog, the oldest withdrawal age and the gas wallets', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    const old = outbound(1n, 'evm-local', REQUESTED);
    old.createdTime = { seconds: '1000', nanos: 0 };
    degen.outbounds.set(1n, old);
    degen.outbounds.set(2n, outbound(2n, 'evm-local', REQUESTED));
    degen.outbounds.set(3n, outbound(3n, 'evm-local', SIGNED));
    const d = deps(degen, [chain], new MemoryStore(), () => 1_600_000);
    await monitorOnce(d);
    expect(await gauge(d, 'degen_bridge_backlog', { chain: 'evm-local', stage: 'signing' })).toBe(
      2,
    );
    expect(
      await gauge(d, 'degen_bridge_oldest_pending_seconds', {
        chain: 'evm-local',
        stage: 'signing',
      }),
    ).toBe(600);
    expect(
      await gauge(d, 'degen_bridge_gas_balance', { side: 'evm-local', wallet: '0xRELAYER' }),
    ).toBe(1e18);
    expect(await gauge(d, 'degen_bridge_gas_balance', { side: 'degen' })).toBe(5_000_000);
  });

  it('the relay pass exports signed withdrawals still waiting for a release', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    chain.failReleases = 5;
    degen.outbounds.set(1n, outbound(1n, 'evm-local', SIGNED));
    degen.outbounds.set(2n, outbound(2n, 'evm-local', SIGNED));
    const d = deps(degen, [chain]);
    await relayOnce(d, chain, newRelayState(), { index: 0, count: 1, graceMs: 0 });
    expect(await gauge(d, 'degen_bridge_backlog', { chain: 'evm-local', stage: 'release' })).toBe(
      2,
    );
    // A later instance (fresh backoff state) releases both: nothing waits any more.
    chain.failReleases = 0;
    const later = deps(degen, [chain], new MemoryStore());
    await relayOnce(later, chain, newRelayState(), { index: 0, count: 1, graceMs: 0 });
    expect(
      await gauge(later, 'degen_bridge_backlog', { chain: 'evm-local', stage: 'release' }),
    ).toBe(0);
  });

  it('reconcile exports the vault margin, negative on a shortfall', async () => {
    const degen = new FakeDegen();
    const chain = new FakeChain('evm-local');
    degen.assets = [
      bridgeV1.Asset.fromPartial({
        originChain: 'evm-local',
        originAddress: '0xTOKEN',
        ta: 'ta1',
        symbol: 'USDC',
      }),
    ];
    degen.supply.set('ta1', 120n);
    chain.vault.set('0xTOKEN', 100n);
    const d = deps(degen, [chain]);
    await reconcileOnce(d, { autoPause: false });
    expect(
      await gauge(d, 'degen_bridge_reconcile_margin', { chain: 'evm-local', asset: 'USDC' }),
    ).toBe(-20);
  });
});

describe('store contract', () => {
  it('MemoryStore is a drop-in for the loops', () => {
    expect(asStore(new MemoryStore())).toBeDefined();
  });
});
