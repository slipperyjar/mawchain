/**
 * One-click trades (P13 §1, §3, §5). A trade intent (buy N DEGEN, sell X %, sell initials) runs on
 * the selected trading wallets in parallel, each with its own TxManager (own sequence, shared gas
 * cache). The click goes straight to a signed broadcast: the quote is pure math on the warm router
 * source, gas comes from the cache, the sequence is local, and nothing asks for a confirmation
 * because the key is in this tab.
 *
 * The trade appears in the feed and the position at once (pending); the indexer's trade with the
 * same tx hash replaces it, a chain refusal rolls it back with a humanized toast.
 */
import { DENOM } from '@degen/config';
import { denomFromTA, type Quote, type Router } from '@degen/sdk';
import type { Address, TokenAddress } from '@degen/types';
import { txToast, toast } from '@degen/ui';
import { humanizeError } from '../lib/errors';
import { sellAmount, splitAmount } from '../lib/presets';
import type { FastRouterSource } from './fast-source';
import type { LatencyLog } from './latency';
import type { PendingTrades } from './pending';
import type { TradingWallet } from './wallets';

/** udegen left in a wallet for fees when it buys with everything (0.05 DEGEN). */
export const FEE_RESERVE = 50_000n;

export type TradeSource = 'pulse' | 'token' | 'hotkey' | 'tracker' | 'positions' | 'portfolio';

export type TradeIntent =
  | { side: 'buy'; amount: bigint }
  | { side: 'sell'; pctBps: number }
  /** sell exactly enough to get back what the position cost (per wallet, udegen) */
  | { side: 'initials'; costs: ReadonlyMap<Address, bigint> };

export interface TradeRequest {
  ta: TokenAddress;
  symbol: string;
  decimals: number;
  wallets: readonly TradingWallet[];
  intent: TradeIntent;
  source: TradeSource;
  /** performance.now() of the click or key press (latency budget starts here) */
  t0?: number;
}

export interface WalletOutcome {
  wallet: Address;
  ok: boolean;
  txHash: string | null;
  height: number | null;
  error: string | null;
}

export interface EngineDeps {
  router: Router;
  source: FastRouterSource;
  pending: PendingTrades;
  latency: LatencyLog;
  /** cached chain balance (null = unknown) */
  balanceOf: (address: Address, denom: string) => bigint | null;
  /** when the cached balances of an address last arrived (ms, 0 = never); default: always fresh */
  balanceUpdatedAt?: (address: Address) => number;
  /** chain balance from REST when the cache has none */
  fetchBalance: (address: Address, denom: string) => Promise<bigint>;
  slippage: () => { curveBps: number; poolBps: number };
  heightNow: () => number | null;
  /** called after inclusion: refresh balances, portfolio */
  onIncluded?: (wallet: Address, ta: TokenAddress) => void;
  now?: () => number;
}

interface Leg {
  wallet: TradingWallet;
  side: 'buy' | 'sell';
  /** exactIn: amount in; exactOut (initials): quote out */
  amount: bigint;
  exactOut: boolean;
  /** tokens the wallet holds (sells) */
  held: bigint;
}

export class TradeEngine {
  private seq = 0;
  /** legs of a wallet that were sent and have not landed or failed yet */
  private readonly inflight = new Map<Address, number>();
  /** when the last leg of a wallet landed or failed (ms) */
  private readonly settledAt = new Map<Address, number>();
  constructor(private readonly d: EngineDeps) {}

  private clock(): number {
    return this.d.now?.() ?? Date.now();
  }

  /**
   * The cached balances of a wallet describe its chain state: no trade of it is in flight and the
   * cache arrived after its last trade settled. A cache read before the last fill would size a
   * "Sell 50 %" on an old balance.
   */
  private cacheTrusted(address: Address): boolean {
    if ((this.inflight.get(address) ?? 0) > 0) return false;
    const settled = this.settledAt.get(address);
    if (settled === undefined || !this.d.balanceUpdatedAt) return true;
    return this.d.balanceUpdatedAt(address) > settled;
  }

  /** Token balance for a sell: the cache when it is current, else chain REST. */
  private async held(address: Address, denom: string): Promise<bigint> {
    const cached = this.d.balanceOf(address, denom);
    if (cached !== null && cached > 0n && this.cacheTrusted(address)) return cached;
    return this.d.fetchBalance(address, denom);
  }

  private begin(address: Address): void {
    this.inflight.set(address, (this.inflight.get(address) ?? 0) + 1);
  }

  /** A leg landed or failed: the wallet's balances and the token's curve or pools moved. */
  private settle(address: Address, ta: TokenAddress): void {
    const n = (this.inflight.get(address) ?? 1) - 1;
    if (n <= 0) this.inflight.delete(address);
    else this.inflight.set(address, n);
    this.settledAt.set(address, this.clock());
    this.d.source.markBehind(ta);
  }

  /** Per-wallet legs of an intent; wallets with nothing to trade are skipped. */
  private async legs(req: TradeRequest): Promise<{ legs: Leg[]; skipped: string[] }> {
    const denom = denomFromTA(req.ta);
    const skipped: string[] = [];
    const legs: Leg[] = [];
    const { intent } = req;
    if (intent.side === 'buy') {
      const parts = splitAmount(intent.amount, req.wallets.length);
      req.wallets.forEach((w, i) => {
        const amount = parts[i] ?? 0n;
        // an outdated cache does not veto a buy: the chain refuses what the wallet cannot pay
        const known = this.cacheTrusted(w.address) ? this.d.balanceOf(w.address, DENOM.base) : null;
        if (known !== null && known < amount + FEE_RESERVE) {
          skipped.push(`${w.meta.label}: not enough ${DENOM.display}`);
          return;
        }
        if (amount > 0n) legs.push({ wallet: w, side: 'buy', amount, exactOut: false, held: 0n });
      });
      return { legs, skipped };
    }
    await Promise.all(
      req.wallets.map(async (w) => {
        const held = await this.held(w.address, denom);
        if (held <= 0n) {
          skipped.push(`${w.meta.label}: no ${req.symbol}`);
          return;
        }
        if (intent.side === 'sell') {
          const amount = sellAmount(held, intent.pctBps);
          if (amount > 0n) legs.push({ wallet: w, side: 'sell', amount, exactOut: false, held });
          return;
        }
        const cost = intent.costs.get(w.address) ?? 0n;
        if (cost <= 0n) {
          skipped.push(`${w.meta.label}: nothing invested`);
          return;
        }
        legs.push({ wallet: w, side: 'sell', amount: cost, exactOut: true, held });
      }),
    );
    return { legs, skipped };
  }

  /** Runs the intent; resolves when every leg is included or failed (the UI does not wait on it). */
  async execute(req: TradeRequest): Promise<WalletOutcome[]> {
    const t0 = req.t0 ?? performance.now();
    if (req.wallets.length === 0) {
      toast.error('Unlock a trading wallet first');
      return [];
    }
    const warm = this.d.source.isWarm(req.ta);
    // Warm-up runs once per token; afterwards it is a no-op and quotes need no network.
    const [{ legs, skipped }] = await Promise.all([this.legs(req), this.d.source.warm(req.ta)]);
    for (const s of skipped) toast.info(s);
    if (legs.length === 0) return [];
    return Promise.all(legs.map((leg) => this.runLeg(req, leg, t0, warm)));
  }

  private async runLeg(
    req: TradeRequest,
    leg: Leg,
    t0: number,
    warm: boolean,
  ): Promise<WalletOutcome> {
    const { pending, latency } = this.d;
    const address = leg.wallet.address;
    const sampleId = `t${++this.seq}`;
    const venue = this.d.source.venueOf(req.ta);
    latency.start({ id: sampleId, ta: req.ta, side: leg.side, wallet: address, venue, warm, t0 });
    const denom = denomFromTA(req.ta);
    const slip = this.d.slippage();
    const quoteNow = () =>
      this.d.router.quote({
        denomIn: leg.side === 'buy' ? DENOM.base : denom,
        denomOut: leg.side === 'buy' ? denom : DENOM.base,
        amount: leg.amount,
        side: leg.exactOut ? 'exactOut' : 'exactIn',
        slippageBps: venue === 'amm' ? slip.poolBps : slip.curveBps,
        sender: address,
      });
    let quote: Quote;
    try {
      try {
        quote = await quoteNow();
      } catch (first) {
        // The memory may trail the chain (an indexer update still on its way): re-read the
        // curve or pools once before telling the trader the trade cannot be quoted.
        if (!warm) throw first;
        this.d.source.markBehind(req.ta);
        await this.d.source.warm(req.ta);
        quote = await quoteNow();
      }
    } catch (e) {
      latency.fail(sampleId);
      const h = humanizeError(e);
      toast.error(h.title, { description: h.hint ?? undefined });
      return { wallet: address, ok: false, txHash: null, height: null, error: h.title };
    }
    if (leg.exactOut && BigInt(quote.maxIn) > leg.held) {
      // the position is worth less than it cost: there are no initials to take out
      latency.fail(sampleId);
      toast.info(`${leg.wallet.meta.label}: position is below its cost, nothing to take out`);
      return { wallet: address, ok: false, txHash: null, height: null, error: 'Below cost' };
    }
    latency.mark(sampleId, 'quoted');

    const id = pending.nextId();
    const buy = leg.side === 'buy';
    pending.add({
      id,
      wallet: address,
      ta: req.ta,
      side: leg.side,
      venue: quote.venue,
      tokenAmount: buy ? quote.expectedOut : quote.amountIn,
      quoteAmount: buy ? quote.amountIn : quote.expectedOut,
      txHash: null,
      status: 'signing',
      ts: this.d.now?.() ?? Date.now(),
      sampleId,
    });
    const verb = buy ? 'Buy' : 'Sell';
    const multi = req.wallets.length > 1 ? ` · ${leg.wallet.meta.label}` : '';
    const t = txToast.pending({ description: `${verb} $${req.symbol}${multi}` });
    this.begin(address);
    try {
      const res = await leg.wallet.tx.send(quote.msgs, {
        gasHint: quote.gasHint,
        onStatus: (s, hash) => {
          if (s === 'broadcasting') {
            latency.mark(sampleId, 'sent', { height: this.d.heightNow() });
            if (hash) pending.update(id, { txHash: hash, status: 'sent' });
          } else if (s === 'pending') {
            latency.mark(sampleId, 'checktx');
            if (hash) pending.update(id, { txHash: hash, status: 'sent' });
          }
        },
      });
      latency.mark(sampleId, 'included', { height: res.height });
      this.settle(address, req.ta);
      pending.update(id, { txHash: res.txHash, status: 'included' });
      t.confirmed({ height: res.height ?? 0, hash: res.txHash });
      this.d.onIncluded?.(address, req.ta);
      return { wallet: address, ok: true, txHash: res.txHash, height: res.height, error: null };
    } catch (e) {
      this.settle(address, req.ta);
      latency.fail(sampleId);
      pending.remove(id);
      const h = humanizeError(e);
      const hash = (e as { txHash?: string | null }).txHash ?? null;
      t.failed({ ...h, hash });
      return { wallet: address, ok: false, txHash: hash, height: null, error: h.title };
    }
  }
}
