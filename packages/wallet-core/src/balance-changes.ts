/**
 * Balance preview from a simulation (P08 §1): the `coin_spent` / `coin_received` events of the
 * simulated tx give the exact amounts the signer's balances would change by. Integers only.
 */
import type { TxEvent } from '@degen/sdk/client';

export interface BalanceChange {
  denom: string;
  /** Signed integer in base units ("-1500000" = −1.5 DEGEN). */
  amount: string;
}

const COIN_RE = /^(\d+)([a-zA-Z][a-zA-Z0-9/:._-]{1,127})$/;

/** "10udegen,5t/maw1…" → [{amount: 10n, denom: 'udegen'}, …]. Invalid parts are skipped. */
export function parseCoins(value: string): Array<{ denom: string; amount: bigint }> {
  return value
    .split(',')
    .map((s) => COIN_RE.exec(s.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ denom: m[2] as string, amount: BigInt(m[1] as string) }));
}

/**
 * Walks an event's attributes in order and pairs each `amount` with the party attribute
 * (`spender` / `receiver`) seen before it, so merged legacy events are attributed correctly.
 */
function pairs(e: TxEvent, partyKey: string): Array<{ party: string; amount: string }> {
  const out: Array<{ party: string; amount: string }> = [];
  let party: string | null = null;
  for (const a of e.attributes) {
    if (a.key === partyKey) party = a.value;
    else if (a.key === 'amount' && party !== null) out.push({ party, amount: a.value });
  }
  return out;
}

/**
 * Net change per denom for `address`, from simulate events. `feePaid` (what the simulation itself
 * charged as the fee) is added back so the preview shows the effect of the messages; the real fee
 * is shown separately.
 */
export function balanceChanges(
  events: readonly TxEvent[],
  address: string,
  feePaid: ReadonlyArray<{ denom: string; amount: string }> = [],
): BalanceChange[] {
  const delta = new Map<string, bigint>();
  const add = (denom: string, v: bigint) => delta.set(denom, (delta.get(denom) ?? 0n) + v);
  for (const e of events) {
    const sign = e.type === 'coin_spent' ? -1n : e.type === 'coin_received' ? 1n : 0n;
    if (sign === 0n) continue;
    for (const p of pairs(e, sign < 0n ? 'spender' : 'receiver')) {
      if (p.party !== address) continue;
      for (const c of parseCoins(p.amount)) add(c.denom, sign * c.amount);
    }
  }
  for (const f of feePaid) add(f.denom, BigInt(f.amount));
  return [...delta.entries()]
    .filter(([, v]) => v !== 0n)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([denom, v]) => ({ denom, amount: v.toString() }));
}
