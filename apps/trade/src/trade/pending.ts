/**
 * Optimistic trades (P13 §5): a trade shows up in the feed and the position the moment it is sent,
 * marked pending. It leaves this list when the indexer's trade with the same tx hash arrives
 * (`trades:wallet:{addr}`), or rolls back when the chain refuses it.
 */
import type { Address, TokenAddress } from '@degen/types';
import type { TradeLike } from '../lib/position';

export type PendingStatus = 'signing' | 'sent' | 'included';

export interface PendingTrade extends TradeLike {
  /** `pending:{n}` until confirmed */
  id: string;
  wallet: Address;
  ta: TokenAddress;
  venue: 'curve' | 'amm';
  txHash: string | null;
  status: PendingStatus;
  ts: number;
  /** latency sample id */
  sampleId: string;
}

/** After inclusion, how long we wait for the indexer's trade before dropping the optimistic one. */
export const CONFIRM_GRACE_MS = 20_000;

export class PendingTrades {
  private list: PendingTrade[] = [];
  private readonly listeners = new Set<() => void>();
  private seq = 0;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  getAll = (): readonly PendingTrade[] => this.list;

  private set(next: PendingTrade[]): void {
    this.list = next;
    for (const l of this.listeners) l();
  }

  nextId(): string {
    this.seq += 1;
    return `pending:${this.seq}`;
  }

  add(t: PendingTrade): void {
    this.set([t, ...this.list]);
  }

  update(id: string, patch: Partial<Pick<PendingTrade, 'txHash' | 'status'>>): void {
    if (!this.list.some((t) => t.id === id)) return;
    this.set(this.list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    if (patch.status === 'included') {
      // the indexer normally confirms within a second; never keep a ghost forever
      this.timers.set(
        id,
        setTimeout(() => this.remove(id), CONFIRM_GRACE_MS),
      );
    }
  }

  remove(id: string): void {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
    if (!this.list.some((x) => x.id === id)) return;
    this.set(this.list.filter((x) => x.id !== id));
  }

  /** The indexer reported the trade of this tx: returns the optimistic entries it replaced. */
  confirm(txHash: string): PendingTrade[] {
    const hash = txHash.toUpperCase();
    const hit = this.list.filter((t) => t.txHash?.toUpperCase() === hash);
    for (const t of hit) this.remove(t.id);
    return hit;
  }

  of(wallet: Address, ta?: TokenAddress): PendingTrade[] {
    return this.list.filter((t) => t.wallet === wallet && (!ta || t.ta === ta));
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
