import { describe, expect, it, vi } from 'vitest';
import { denomFromTA, Router, toBech32, type RouterParams, type TxManager } from '@degen/sdk';
import { curve as curveMath } from '@degen/sdk/math';
import type { Address } from '@degen/types';
import { FastRouterSource } from '../src/trade/fast-source';
import { LatencyLog } from '../src/trade/latency';
import { PendingTrades, type PendingTrade } from '../src/trade/pending';
import { FEE_RESERVE, TradeEngine, type EngineDeps } from '../src/trade/engine';
import type { TradingWallet } from '../src/trade/wallets';
import { TA } from './fixtures';

const PARAMS: RouterParams = {
  curve: curveMath.DEFAULT_CURVE_PARAMS,
  protocolShareBps: 7000,
  maxHops: 3,
};
const INITIAL = curveMath.newCurveState(PARAMS.curve);
const DENOM_T = denomFromTA(TA);
/** The curve after 1 000 DEGEN went in (v_quote * v_token stays k; real reserves move with it). */
const K = BigInt(INITIAL.vQuote) * BigInt(INITIAL.vToken);
const V_QUOTE = BigInt(INITIAL.vQuote) + 1_000_000_000n;
const V_TOKEN = K / V_QUOTE;
const BOUGHT = BigInt(INITIAL.vToken) - V_TOKEN;
const LIVE = {
  vQuote: String(V_QUOTE),
  vToken: String(V_TOKEN),
  rQuote: '1000000000',
  rToken: String(BigInt(INITIAL.rToken) - BOUGHT),
};

function client() {
  return {
    routerParams: async () => PARAMS,
    getCurve: async (ta: string) =>
      ({
        curve: {
          ta,
          ...LIVE,
          initialRealToken: String(PARAMS.curve.initialRealToken),
          complete: false,
        },
      }) as never,
    getPoolsByDenom: async () => [],
    getPool: async () => null as never,
  };
}

let hashSeq = 0;
/** TxManager double: reports broadcasting → pending, then the inclusion (or a refusal). */
function wallet(n: number, behaviour: 'ok' | 'fail' = 'ok') {
  const sent: unknown[][] = [];
  const tx = {
    send: vi.fn(async (msgs: unknown[], opts: { onStatus?: (s: string, h?: string) => void }) => {
      sent.push(msgs);
      const hash = `HASH${++hashSeq}`;
      opts.onStatus?.('signing');
      opts.onStatus?.('broadcasting', hash);
      opts.onStatus?.('pending', hash);
      await Promise.resolve();
      if (behaviour === 'fail') throw Object.assign(new Error('out of gas'), { txHash: hash });
      return {
        txHash: hash,
        height: 12,
        code: 0,
        rawLog: '',
        gasWanted: 1,
        gasUsed: 1,
        sequence: '1',
      };
    }),
  };
  const address = toBech32(
    Uint8Array.from({ length: 20 }, (_, i) => (i * 7 + n) & 0xff),
  ) as Address;
  const w: TradingWallet = {
    meta: { id: `w${n}`, label: `Wallet ${n}`, address, createdAt: 0, source: 'created' },
    address,
    tx: tx as unknown as TxManager,
  };
  return { w, tx, sent };
}

function setup(over: Partial<EngineDeps> = {}) {
  const source = new FastRouterSource(client());
  const pending = new PendingTrades();
  const latency = new LatencyLog();
  const added: PendingTrade[] = [];
  const origAdd = pending.add.bind(pending);
  pending.add = (t) => {
    added.push(t);
    origAdd(t);
  };
  const deps: EngineDeps = {
    router: new Router(source),
    source,
    pending,
    latency,
    balanceOf: () => null,
    fetchBalance: async () => 0n,
    slippage: () => ({ curveBps: 1000, poolBps: 300 }),
    heightNow: () => 11,
    onIncluded: vi.fn(),
    ...over,
  };
  return { engine: new TradeEngine(deps), deps, pending, latency, added };
}

const req = (
  wallets: TradingWallet[],
  intent: Parameters<TradeEngine['execute']>[0]['intent'],
) => ({
  ta: TA,
  symbol: 'TRENCH',
  decimals: 6,
  wallets,
  intent,
  source: 'token' as const,
  t0: performance.now(),
});

describe('TradeEngine', () => {
  it('splits a multi-wallet buy into parallel legs that sum to the amount', async () => {
    const ws = [wallet(1), wallet(2), wallet(3)];
    const { engine, added, pending, latency, deps } = setup();
    const out = await engine.execute(
      req(
        ws.map((x) => x.w),
        { side: 'buy', amount: 100_000_001n },
      ),
    );
    expect(out.every((o) => o.ok)).toBe(true);
    expect(ws.every((x) => x.tx.send.mock.calls.length === 1)).toBe(true);
    const spent = added.map((t) => BigInt(t.quoteAmount));
    expect(spent.reduce((a, b) => a + b, 0n)).toBe(100_000_001n);
    expect(added.every((t) => t.side === 'buy' && BigInt(t.tokenAmount) > 0n)).toBe(true);
    // every optimistic entry waits for the indexer's trade (included, hash known)
    expect(pending.getAll().every((t) => t.status === 'included' && t.txHash)).toBe(true);
    const s = latency.list();
    expect(s).toHaveLength(3);
    expect(
      s.every(
        (x) =>
          x.marks.quoted !== undefined &&
          x.marks.sent !== undefined &&
          x.marks.included !== undefined,
      ),
    ).toBe(true);
    expect(s[0]?.sentHeight).toBe(11);
    expect(s[0]?.includedHeight).toBe(12);
    expect(deps.onIncluded).toHaveBeenCalledTimes(3);
    pending.dispose();
  });

  it('skips a wallet that cannot pay the buy and its fee', async () => {
    const [a, b] = [wallet(1), wallet(2)];
    const { engine, pending } = setup({
      balanceOf: (addr) =>
        addr === a.w.address ? 50_000_000n + FEE_RESERVE : 50_000_000n + FEE_RESERVE - 1n,
    });
    const out = await engine.execute(req([a.w, b.w], { side: 'buy', amount: 100_000_000n }));
    expect(out).toHaveLength(1);
    expect(a.tx.send).toHaveBeenCalledTimes(1);
    expect(b.tx.send).toHaveBeenCalledTimes(0);
    pending.dispose();
  });

  it('sells a percent of the balance read from chain when the cache has none', async () => {
    const a = wallet(1);
    const fetchBalance = vi.fn(async () => 1_000_000_001n);
    const { engine, added, pending } = setup({ fetchBalance });
    await engine.execute(req([a.w], { side: 'sell', pctBps: 5_000 }));
    expect(fetchBalance).toHaveBeenCalledWith(a.w.address, DENOM_T);
    expect(added[0]?.side).toBe('sell');
    expect(added[0]?.tokenAmount).toBe('500000000');
    pending.dispose();
  });

  it('sizes a sell on the chain balance when the cache predates the last fill', async () => {
    const a = wallet(1);
    let clock = 1_000;
    let cacheAt = 500;
    const fetchBalance = vi.fn(async () => 8_000_000_000n);
    const { engine, added, pending } = setup({
      // the cache still holds the balance from before the buy below
      balanceOf: (_addr, denom) => (denom === DENOM_T ? 2_000_000_000n : 1_000_000_000n),
      balanceUpdatedAt: () => cacheAt,
      fetchBalance,
      now: () => clock,
    });
    await engine.execute(req([a.w], { side: 'buy', amount: 10_000_000n }));
    clock = 2_000;
    await engine.execute(req([a.w], { side: 'sell', pctBps: 5_000 }));
    expect(fetchBalance).toHaveBeenCalledTimes(1);
    expect(added[1]?.tokenAmount).toBe('4000000000');
    // once the cache has caught up with the fill, the click needs no round trip
    cacheAt = 3_000;
    await engine.execute(req([a.w], { side: 'sell', pctBps: 5_000 }));
    expect(fetchBalance).toHaveBeenCalledTimes(1);
    expect(added[2]?.tokenAmount).toBe('1000000000');
    pending.dispose();
  });

  it('does not veto a buy on a cached balance older than the last fill', async () => {
    const a = wallet(1);
    const { engine, pending } = setup({
      // the cache says the wallet is empty, but it was read before the sell below landed
      balanceOf: () => 0n,
      balanceUpdatedAt: () => 500,
      fetchBalance: async () => 1_000_000_000n,
      now: () => 1_000,
    });
    await engine.execute(req([a.w], { side: 'sell', pctBps: 10_000 }));
    expect(a.tx.send).toHaveBeenCalledTimes(1);
    await engine.execute(req([a.w], { side: 'buy', amount: 10_000_000n }));
    expect(a.tx.send).toHaveBeenCalledTimes(2);
    pending.dispose();
  });

  it('skips a buy the current cache says the wallet cannot pay', async () => {
    const a = wallet(1);
    const { engine, pending } = setup({ balanceOf: () => 0n, balanceUpdatedAt: () => 500 });
    expect(await engine.execute(req([a.w], { side: 'buy', amount: 10_000_000n }))).toEqual([]);
    expect(a.tx.send).not.toHaveBeenCalled();
    pending.dispose();
  });

  it('rolls back the optimistic trade when the chain refuses it', async () => {
    const a = wallet(1, 'fail');
    const { engine, pending, latency } = setup();
    const out = await engine.execute(req([a.w], { side: 'buy', amount: 10_000_000n }));
    expect(out[0]?.ok).toBe(false);
    expect(out[0]?.txHash).toMatch(/^HASH/);
    expect(pending.getAll()).toHaveLength(0);
    expect(latency.list()[0]?.failed).toBe(true);
    pending.dispose();
  });

  it('takes initials out only while the position is worth more than it cost', async () => {
    const a = wallet(1);
    const b = wallet(2);
    const held = 5_000_000_000_000n; // 5M tokens bought early on the curve
    const { engine, added, pending } = setup({ balanceOf: () => held });
    // 5M tokens fetch about 24.8 DEGEN at this price
    // a: cost 10 DEGEN → sells just enough tokens to get 10 DEGEN back
    // b: cost 30 DEGEN, more than the whole position fetches → nothing to take out
    const costs = new Map<Address, bigint>([
      [a.w.address, 10_000_000n],
      [b.w.address, 30_000_000n],
    ]);
    const out = await engine.execute(req([a.w, b.w], { side: 'initials', costs }));
    const byWallet = new Map(out.map((o) => [o.wallet, o]));
    expect(byWallet.get(a.w.address)?.ok).toBe(true);
    expect(byWallet.get(b.w.address)?.error).toBe('Below cost');
    expect(b.tx.send).not.toHaveBeenCalled();
    expect(added).toHaveLength(1);
    expect(BigInt(added[0]?.tokenAmount ?? '0')).toBeLessThan(held);
    expect(added[0]?.quoteAmount).toBe('10000000');
    pending.dispose();
  });

  it('asks for an unlocked wallet when none is selected', async () => {
    const { engine, pending } = setup();
    expect(await engine.execute(req([], { side: 'buy', amount: 1n }))).toEqual([]);
    pending.dispose();
  });
});
