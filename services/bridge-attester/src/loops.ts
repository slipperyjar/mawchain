/**
 * The attester's four loops. Each `*Once` function is one round, with every dependency passed in, so tests drive
 * them with fakes and `main.ts` runs them on timers (`every`, no overlap).
 *
 *  - watch: finalized deposits → MsgSubmitInbound, cursor stored after the whole batch is voted;
 *  - sign: withdrawals still collecting signatures → our signature, only when the chain's release payload equals the
 *    one computed here;
 *  - relay: signed withdrawals → `release` on the external chain, primary relayer by id, the others after a grace
 *    period (one attester offline must not stall withdrawals), exponential backoff per withdrawal;
 *  - reconcile (every 5 min): wrapped supply on Degen ≤ vault on the origin chain, per asset; a violation pauses
 *    every side through the guardian keys when AUTO_PAUSE is on. Refused deposits are retried here too.
 */
import type { Logger } from '@degen/service-shared';
import { bridgeV1 } from '@degen/proto-ts';
import type { Store } from './db.ts';
import type { BridgeMetrics } from './metrics.ts';
import {
  type DegenPort,
  type ExternalChain,
  type ExternalDeposit,
  type ReleaseOrder,
  RejectedError,
  TransientError,
} from './ports.ts';

export interface Deps {
  degen: DegenPort;
  chains: ExternalChain[];
  store: Store;
  metrics: BridgeMetrics;
  log: Logger;
  now?: () => number;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ------------------------------------------------------------------------------------------------ watch

async function vote(d: Deps, dep: ExternalDeposit): Promise<void> {
  const existing = await d.degen.inbound(dep.chain, dep.originTxId, dep.eventIndex);
  const voted =
    existing &&
    (existing.inbound?.status === bridgeV1.InboundStatus.INBOUND_STATUS_MINTED ||
      existing.inbound?.votes.some((v) => v.attester === d.degen.address));
  if (voted) {
    d.metrics.votes.inc({ chain: dep.chain, result: 'duplicate' });
    return;
  }
  try {
    const r = await d.degen.submitInbound(dep);
    d.metrics.votes.inc({ chain: dep.chain, result: r });
    d.log.info(
      {
        chain: dep.chain,
        tx: dep.originTxId,
        idx: dep.eventIndex,
        nonce: dep.nonce.toString(),
        result: r,
      },
      'inbound vote',
    );
  } catch (e) {
    if (!(e instanceof RejectedError)) throw e;
    d.metrics.votes.inc({ chain: dep.chain, result: 'rejected' });
    d.log.warn(
      { chain: dep.chain, tx: dep.originTxId, idx: dep.eventIndex, reason: e.reason },
      'deposit refused by x/bridge',
    );
    await d.store.reject({ ...dep, depositNonce: dep.nonce, reason: e.reason });
  }
}

/** One watch round for one chain. Returns the number of deposits voted. */
export async function watchOnce(d: Deps, chain: ExternalChain): Promise<number> {
  const name = `${chain.id}:deposits`;
  const cursor = await d.store.cursor(name);
  const { deposits, next, lag } = await chain.scan(cursor);
  for (const dep of deposits) await vote(d, dep);
  if (next !== cursor) await d.store.setCursor(name, next);
  d.metrics.cursor.set({ chain: chain.id }, Number(next));
  d.metrics.lag.set({ chain: chain.id }, lag);
  return deposits.length;
}

/** Retries deposits the chain refused earlier (a params change may accept them now). */
export async function retryRejectionsOnce(d: Deps): Promise<void> {
  for (const r of await d.store.rejections()) {
    try {
      const dep: ExternalDeposit = { ...r, nonce: r.depositNonce };
      const existing = await d.degen.inbound(r.chain, r.originTxId, r.eventIndex);
      if (existing?.inbound?.votes.some((v) => v.attester === d.degen.address)) {
        await d.store.clearRejection(r.chain, r.originTxId, r.eventIndex);
        continue;
      }
      await d.degen.submitInbound(dep);
      await d.store.clearRejection(r.chain, r.originTxId, r.eventIndex);
      d.log.info({ chain: r.chain, tx: r.originTxId }, 'refused deposit accepted on retry');
    } catch (e) {
      if (e instanceof RejectedError) await d.store.reject({ ...r, reason: e.reason });
      else if (!(e instanceof TransientError)) throw e;
    }
  }
  d.metrics.rejections.set(await d.store.rejectionCount());
}

// ------------------------------------------------------------------------------------------------ sign

export function orderOf(o: bridgeV1.Outbound): ReleaseOrder {
  return {
    id: BigInt(o.id),
    chain: o.destChain,
    asset: o.originAsset,
    recipient: o.destAddress,
    amount: BigInt(o.amount),
  };
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** One signing round for one chain. Returns the number of signatures submitted. */
export async function signOnce(d: Deps, chain: ExternalChain): Promise<number> {
  const pending = await d.degen.outboundsByStatus(
    chain.id,
    bridgeV1.OutboundStatus.OUTBOUND_STATUS_REQUESTED,
  );
  let n = 0;
  for (const o of pending) {
    if (o.signatures.some((s) => s.attester === d.degen.address)) continue;
    const order = orderOf(o);
    const q = await d.degen.outbound(order.id);
    if (!q) continue;
    const local = chain.releasePayload(order);
    if (!sameBytes(local, q.releasePayload)) {
      d.metrics.payloadMismatch.inc({ chain: chain.id });
      d.log.error(
        { chain: chain.id, id: o.id },
        'release payload from the chain differs from the local one: not signing',
      );
      continue;
    }
    const sig = await chain.sign(local);
    try {
      const r = await d.degen.submitOutboundSig(order.id, sig);
      d.metrics.signatures.inc({ chain: chain.id, result: r });
      if (r === 'submitted') n++;
    } catch (e) {
      if (e instanceof RejectedError) {
        d.metrics.signatures.inc({ chain: chain.id, result: 'failed' });
        d.log.error(
          { chain: chain.id, id: o.id, reason: e.reason },
          'signature refused by x/bridge',
        );
        continue;
      }
      throw e;
    }
  }
  return n;
}

// ------------------------------------------------------------------------------------------------ relay

/** Backoff after `attempts` failures: 5 s, 10 s, 20 s … capped at 10 min. */
export function backoffMs(attempts: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, attempts - 1), 600_000);
}

export interface RelayState {
  /** First time this relayer saw each withdrawal as signed (fallback grace). */
  firstSeen: Map<string, number>;
}

export function newRelayState(): RelayState {
  return { firstSeen: new Map() };
}

/**
 * One relay round for one chain, over withdrawal ids from the stored cursor up to the chain's next id. The cursor
 * moves past ids that are released or belong to other chains; a withdrawal still collecting signatures holds it.
 */
export async function relayOnce(
  d: Deps,
  chain: ExternalChain,
  state: RelayState,
  opts: { index: number; count: number; graceMs: number; maxIds?: number },
): Promise<number> {
  const now = d.now ?? Date.now;
  const name = `${chain.id}:relay`;
  const start = BigInt((await d.store.cursor(name)) ?? '1');
  const end = BigInt((await d.degen.status()).nextOutboundId);
  let cursor = start;
  let holding = false;
  let released = 0;
  let waiting = 0;
  let oldest = 0;
  const max = BigInt(opts.maxIds ?? 200);
  for (let id = start; id < end && id < start + max; id++) {
    const q = await d.degen.outbound(id);
    const o = q?.outbound;
    let finished = !o || o.destChain !== chain.id;
    if (o && !finished) {
      if (o.status !== bridgeV1.OutboundStatus.OUTBOUND_STATUS_SIGNED) {
        holding = true;
        continue;
      }
      const key = `${chain.id}:${id}`;
      if (await chain.isReleased(id)) {
        finished = true;
        await d.store.relayDone(id, chain.id, null);
        state.firstSeen.delete(key);
      } else {
        const seen = state.firstSeen.get(key) ?? now();
        state.firstSeen.set(key, seen);
        const primary = Number(id % BigInt(opts.count)) === opts.index;
        const prior = await d.store.relay(id);
        const due = !prior || prior.nextAt.getTime() <= now();
        if ((primary || now() - seen >= opts.graceMs) && due) {
          try {
            const tx = await chain.release(
              orderOf(o),
              o.signatures.map((s) => ({ signer: s.signer, signature: s.signature })),
            );
            await d.store.relayDone(id, chain.id, tx);
            d.metrics.releases.inc({ chain: chain.id, result: 'released' });
            d.log.info({ chain: chain.id, id: id.toString(), tx }, 'released');
            finished = true;
            released++;
            state.firstSeen.delete(key);
          } catch (e) {
            if (await chain.isReleased(id).catch(() => false)) {
              d.metrics.releases.inc({ chain: chain.id, result: 'already' });
              await d.store.relayDone(id, chain.id, null);
              finished = true;
            } else {
              const attempts = (prior?.attempts ?? 0) + 1;
              await d.store.relayFailed(
                id,
                chain.id,
                errMsg(e),
                new Date(now() + backoffMs(attempts)),
              );
              d.metrics.releases.inc({ chain: chain.id, result: 'failed' });
              d.log.warn(
                { chain: chain.id, id: id.toString(), attempts, err: errMsg(e) },
                'release failed, backing off',
              );
            }
          }
        }
      }
    }
    if (finished && !holding && id === cursor) cursor = id + 1n;
    if (!finished) holding = true;
    if (o && !finished && o.status === bridgeV1.OutboundStatus.OUTBOUND_STATUS_SIGNED) {
      waiting++;
      oldest = Math.max(oldest, ageSeconds(o.createdTime, now()));
    }
  }
  if (cursor !== start) await d.store.setCursor(name, cursor.toString());
  d.metrics.backlog.set({ chain: chain.id, stage: 'release' }, waiting);
  d.metrics.oldestPending.set({ chain: chain.id, stage: 'release' }, waiting > 0 ? oldest : 0);
  return released;
}

// ------------------------------------------------------------------------------------------------ reconcile

export interface ReconcileResult {
  ok: boolean;
  checked: number;
  paused: string[];
}

/**
 * Compares, for every bridge asset of our chains, the wrapped supply on Degen with the vault on the origin chain.
 * Supply above the vault means tokens exist on Degen without collateral (a forged mint or an unburned release):
 * with AUTO_PAUSE every side is paused through the guardian keys.
 */
export async function reconcileOnce(
  d: Deps,
  opts: { autoPause: boolean },
): Promise<ReconcileResult> {
  const params = await d.degen.params();
  const status = await d.degen.status();
  d.metrics.paused.set({ side: 'degen' }, status.paused ? 1 : 0);
  const mismatches: string[] = [];
  let checked = 0;
  for (const chain of d.chains) {
    d.metrics.paused.set({ side: chain.id }, (await chain.paused()) ? 1 : 0);
    for (const a of params.assets.filter((x) => x.originChain === chain.id)) {
      const limits = await d.degen.limits(a.ta);
      if (!limits) continue;
      const supply = BigInt(limits.supply);
      const locked = await chain.locked(a.originAddress);
      const ok = supply <= locked;
      checked++;
      d.metrics.reconcileOk.set({ chain: chain.id, asset: a.symbol }, ok ? 1 : 0);
      d.metrics.reconcileMargin.set({ chain: chain.id, asset: a.symbol }, Number(locked - supply));
      await d.store.recordReconcile({
        chain: chain.id,
        originAsset: a.originAddress,
        ta: a.ta,
        supply,
        locked,
        ok,
        paused: status.paused,
      });
      const fields = {
        chain: chain.id,
        asset: a.symbol,
        supply: supply.toString(),
        locked: locked.toString(),
      };
      if (ok) d.log.debug(fields, 'reconcile ok');
      else {
        d.log.error(fields, 'reconcile mismatch: wrapped supply exceeds the vault');
        mismatches.push(`${chain.id}/${a.symbol}`);
      }
    }
  }
  const paused: string[] = [];
  if (mismatches.length > 0) {
    d.metrics.reconcileRuns.inc({ result: 'mismatch' });
    if (opts.autoPause) {
      const reason = `auto-pause: supply exceeds vault (${mismatches.join(', ')})`.slice(0, 256);
      const sides: Array<[string, () => Promise<unknown>]> = [
        ...(status.paused
          ? []
          : [['degen', () => d.degen.pause(reason)] as [string, () => Promise<unknown>]]),
        ...d.chains.map(
          (c) =>
            [c.id, async () => ((await c.paused()) ? null : c.pause(reason))] as [
              string,
              () => Promise<unknown>,
            ],
        ),
      ];
      for (const [side, fn] of sides) {
        try {
          await fn();
          paused.push(side);
          d.metrics.autoPauses.inc({ side });
          d.metrics.paused.set({ side }, 1);
          d.log.error({ side, reason }, 'auto-paused');
        } catch (e) {
          d.metrics.errors.inc({ component: 'auto-pause' });
          d.log.error({ side, err: errMsg(e) }, 'auto-pause failed');
        }
      }
    }
  } else {
    d.metrics.reconcileRuns.inc({ result: 'ok' });
  }
  return { ok: mismatches.length === 0, checked, paused };
}

// ------------------------------------------------------------------------------------------------ monitor

const ageSeconds = (t: { seconds: string | number | bigint } | undefined, nowMs: number): number =>
  t ? Math.max(0, Math.floor(nowMs / 1000) - Number(t.seconds)) : 0;

/**
 * Operational gauges for dashboards and alerts (infra/monitoring): withdrawals still collecting signatures and
 * signed withdrawals not yet paid out per chain, deposits queued by the daily window, the age of the oldest item
 * of each stage, and the gas wallets of this instance. Gauges are float64 by Prometheus design: they feed alerts
 * only and never flow back into an amount.
 */
export async function monitorOnce(d: Deps): Promise<void> {
  const now = (d.now ?? Date.now)();
  const status = await d.degen.status();
  d.metrics.backlog.set({ chain: 'degen', stage: 'queued' }, Number(status.queuedInbound));
  d.metrics.gasBalance.set(
    { side: 'degen', wallet: d.degen.address },
    Number(await d.degen.gasBalance()),
  );
  for (const chain of d.chains) {
    const requested = await d.degen.outboundsByStatus(
      chain.id,
      bridgeV1.OutboundStatus.OUTBOUND_STATUS_REQUESTED,
    );
    d.metrics.backlog.set({ chain: chain.id, stage: 'signing' }, requested.length);
    d.metrics.oldestPending.set(
      { chain: chain.id, stage: 'signing' },
      requested.length > 0 ? ageSeconds(requested[0]?.createdTime, now) : 0,
    );
    const gas = await chain.gasBalance();
    if (gas) d.metrics.gasBalance.set({ side: chain.id, wallet: gas.wallet }, Number(gas.balance));
  }
}

// ------------------------------------------------------------------------------------------------ timers

/** Runs `fn` every `ms` without overlap until the returned stop function is called. */
export function every(
  ms: number,
  fn: () => Promise<unknown>,
  onError: (e: unknown) => void,
): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  const tick = async () => {
    if (stopped) return;
    try {
      await fn();
    } catch (e) {
      onError(e);
    }
    if (!stopped) timer = setTimeout(tick, ms);
  };
  timer = setTimeout(tick, 0);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
