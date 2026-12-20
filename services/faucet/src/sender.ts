/**
 * The batch sender (P09 §2): every FAUCET_BATCH_INTERVAL_MS it
 *   1. confirms what was sent (tx lookups) and recovers claims stuck in `sending`;
 *   2. refreshes the balance (dry / low-balance gauge);
 *   3. sends up to FAUCET_BATCH_SIZE queued claims as ONE MsgMultiSend;
 *   4. sends claims of a rejected batch one per tx (`solo`), so one bad recipient cannot sink the
 *      rest; a solo claim the chain refuses is `failed` and gives its X/address slots back.
 *
 * Only one process may sign with the hot key: the sender holds a Postgres advisory lock on a
 * reserved connection; other replicas serve HTTP and stay on standby.
 *
 * Delivery is at most once in practice: the tx hash is recorded before the broadcast completes,
 * and a claim whose broadcast outcome is unknown is only re-queued once its tx is still unknown to
 * the chain after UNKNOWN_TX_GRACE_MS (a rare crash right after a broadcast can pay twice; testnet).
 */
import { DENOM } from '@degen/config';
import { TxError } from '@degen/sdk';
import type { Logger, Sql } from '@degen/service-shared';
import type { ChainPort, Output } from './chain.ts';
import { queueSize, type ClaimRow } from './db.ts';
import type { FaucetEnv } from './env.ts';
import { releaseClaim } from './limits.ts';
import type { FaucetMetrics } from './metrics.ts';

export const MAX_ATTEMPTS = 3;
export const UNKNOWN_TX_GRACE_MS = 90_000;
const SOLO_PER_TICK = 5;
const BALANCE_TTL_MS = 10_000;
const ONE = 10n ** BigInt(DENOM.exponent);
/** Kept aside for fees: a 50-output MultiSend costs far less than one DEGEN. */
export const FEE_RESERVE = ONE;
const LOCK_KEY = 'degen:faucet:sender';

export type SenderRole = 'leader' | 'standby' | 'off';

/** State shared between the sender and the HTTP routes. */
export interface FaucetState {
  faucetAddress: string | null;
  balance: bigint | null;
  balanceAt: number;
  role: SenderRole;
}

export function newState(): FaucetState {
  return { faucetAddress: null, balance: null, balanceAt: 0, role: 'off' };
}

/** The largest payout a claim can get (base × bonus) plus the fee reserve. */
export function maxPayout(env: Pick<FaucetEnv, 'amount' | 'bonusMultiplier'>): bigint {
  return env.amount * BigInt(env.bonusMultiplier);
}

export function isDry(
  state: FaucetState,
  env: Pick<FaucetEnv, 'amount' | 'bonusMultiplier'>,
): boolean {
  return state.balance !== null && state.balance < maxPayout(env) + FEE_RESERVE;
}

/** Whole DEGEN, in base units (02 §3.1: the balance is shown rounded down). */
export const roundDown = (b: bigint): bigint => (b / ONE) * ONE;

/** sdk:insufficient funds (5): the faucet, not the claims, is the problem. */
const isInsufficientFunds = (e: TxError) => e.codespace === 'sdk' && e.txCode === 5;

function failureText(codespace: string, code: number): string {
  return `The chain refused the transfer (${codespace || 'sdk'} error ${code}). Claim again later.`;
}

export interface SenderDeps {
  sql: Sql;
  chain: ChainPort;
  env: Pick<
    FaucetEnv,
    'batchSize' | 'batchIntervalMs' | 'paused' | 'amount' | 'bonusMultiplier' | 'lowBalance'
  >;
  metrics: FaucetMetrics;
  log: Logger;
  state: FaucetState;
  now?: () => number;
}

export class Sender {
  private readonly d: SenderDeps;
  private lockConn: Awaited<ReturnType<Sql['reserve']>> | null = null;
  private running = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(d: SenderDeps) {
    this.d = d;
    d.state.faucetAddress = d.chain.address;
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  /** Takes the signer lock; true when this process may send. */
  async acquire(): Promise<boolean> {
    if (this.lockConn) return true;
    const conn = await this.d.sql.reserve();
    const [r] = await conn<
      Array<{ ok: boolean }>
    >`select pg_try_advisory_lock(hashtext(${LOCK_KEY})) as ok`;
    if (r?.ok) {
      this.lockConn = conn;
      this.d.state.role = 'leader';
      this.d.log.info({ address: this.d.chain.address }, 'faucet sender: holding the signer lock');
      return true;
    }
    conn.release();
    this.d.state.role = 'standby';
    return false;
  }

  /** Runs `tick` every FAUCET_BATCH_INTERVAL_MS (never overlapping); returns the stop function. */
  start(): () => void {
    const loop = async () => {
      if (!this.running) return;
      try {
        await this.tick();
      } catch (e) {
        this.d.log.error({ err: e instanceof Error ? e.message : String(e) }, 'faucet tick failed');
      }
      if (this.running) this.timer = setTimeout(() => void loop(), this.d.env.batchIntervalMs);
    };
    this.running = true;
    this.timer = setTimeout(() => void loop(), 0);
    return () => {
      this.running = false;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      void this.release();
    };
  }

  /** Gives the signer lock back (shutdown, tests). */
  async release(): Promise<void> {
    const c = this.lockConn;
    if (!c) return;
    this.lockConn = null;
    this.d.state.role = 'off';
    try {
      await c`select pg_advisory_unlock(hashtext(${LOCK_KEY}))`;
    } finally {
      c.release();
    }
  }

  /** One full cycle. Exposed for tests. */
  async tick(): Promise<void> {
    if (!(await this.acquire())) {
      await this.refreshBalance(false);
      return;
    }
    await this.confirm();
    await this.refreshBalance(false);
    this.d.metrics.queue.set(await queueSize(this.d.sql));
    if (this.d.env.paused) return;
    await this.sendBatch();
    await this.sendSolos();
  }

  async refreshBalance(force: boolean): Promise<void> {
    const { state, env, metrics, chain } = this.d;
    if (!force && this.now() - state.balanceAt < BALANCE_TTL_MS) return;
    try {
      state.balance = await chain.balance();
      state.balanceAt = this.now();
      metrics.balanceLow.set(state.balance < env.lowBalance ? 1 : 0);
    } catch (e) {
      this.d.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'balance query failed');
    }
  }

  // ---------------------------------------------------------------- sending

  private async pick(solo: boolean, limit: number): Promise<ClaimRow[]> {
    return this.d.sql<ClaimRow[]>`
      with picked as (
        select id from faucet.claims
        where status = 'queued' and solo = ${solo}
        order by created_at
        limit ${limit}
        for update skip locked
      )
      update faucet.claims c
      set status = 'sending', attempts = c.attempts + 1, tx_hash = null, updated_at = now()
      from picked where c.id = picked.id
      returning c.*`;
  }

  /** Puts picked claims back without counting the attempt (the faucet itself is short). */
  private async putBack(claims: ClaimRow[]): Promise<void> {
    if (!claims.length) return;
    await this.d.sql`
      update faucet.claims set status = 'queued', attempts = greatest(attempts - 1, 0), tx_hash = null, updated_at = now()
      where id in ${this.d.sql(claims.map((c) => c.id))}`;
  }

  private async sendBatch(): Promise<void> {
    const claims = await this.pick(false, this.d.env.batchSize);
    if (claims.length) await this.send(claims);
  }

  private async sendSolos(): Promise<void> {
    for (let i = 0; i < SOLO_PER_TICK; i++) {
      const [claim] = await this.pick(true, 1);
      if (!claim) return;
      await this.send([claim]);
    }
  }

  private async send(claims: ClaimRow[]): Promise<void> {
    const { sql, chain, metrics, log, state } = this.d;
    const outputs: Output[] = claims.map((c) => ({ address: c.address, amount: BigInt(c.amount) }));
    const total = outputs.reduce((a, o) => a + o.amount, 0n);
    await this.refreshBalance(false);
    if (state.balance !== null && state.balance < total + FEE_RESERVE) {
      log.warn({ claims: claims.length }, 'faucet is dry: claims stay queued');
      await this.putBack(claims);
      return;
    }
    const ids = sql(claims.map((c) => c.id));
    let hash: string | null = null;
    try {
      const r = await chain.sendBatch(outputs, (h) => {
        hash = h;
      });
      hash = r.txHash;
      await sql`
        update faucet.claims set status = 'sent', tx_hash = ${r.txHash}, sent_at = now(), updated_at = now()
        where id in ${ids}`;
      metrics.batchSize.observe(claims.length);
      log.info({ txHash: r.txHash, recipients: claims.length }, 'faucet batch sent');
      state.balanceAt = 0; // re-read after the batch lands
    } catch (e) {
      metrics.sendErrors.inc();
      if (e instanceof TxError) {
        log.warn(
          {
            codespace: e.codespace,
            code: e.txCode,
            recipients: claims.length,
            rawLog: e.rawLog.slice(0, 300),
          },
          'faucet batch rejected by CheckTx',
        );
        if (isInsufficientFunds(e)) {
          state.balanceAt = 0;
          await this.putBack(claims);
        } else {
          await this.rejected(claims, failureText(e.codespace, e.txCode));
        }
        return;
      }
      // Unknown outcome (network): keep `sending` with the hash, confirm() decides.
      log.warn(
        { err: e instanceof Error ? e.message : String(e), hash },
        'faucet broadcast outcome unknown',
      );
      if (hash) {
        await sql`update faucet.claims set tx_hash = ${hash}, sent_at = now(), updated_at = now() where id in ${ids}`;
      } else {
        await this.putBack(claims);
      }
    }
  }

  /**
   * The chain refused these claims as one tx: a batch is split into solo claims; a solo claim is
   * retried up to MAX_ATTEMPTS and then fails, giving its X/address slots back.
   */
  private async rejected(claims: ClaimRow[], text: string): Promise<void> {
    const { sql, metrics } = this.d;
    if (claims.length > 1) {
      await sql`
        update faucet.claims set status = 'queued', solo = true, tx_hash = null, updated_at = now()
        where id in ${sql(claims.map((c) => c.id))}`;
      return;
    }
    const [c] = claims;
    if (!c) return;
    if (!c.solo && c.attempts < MAX_ATTEMPTS) {
      await sql`update faucet.claims set status = 'queued', solo = true, tx_hash = null, updated_at = now() where id = ${c.id}`;
      return;
    }
    await sql.begin(async (tx) => {
      await tx`
        update faucet.claims set status = 'failed', error = ${text}, updated_at = now() where id = ${c.id}`;
      await releaseClaim(tx, c.id);
    });
    metrics.paid.inc({ status: 'failed' });
  }

  // ---------------------------------------------------------------- confirming

  /** Settles `sent` claims (and `sending` ones with a hash) from the chain. */
  async confirm(): Promise<void> {
    const { sql, chain, metrics, log } = this.d;
    const open = await sql<ClaimRow[]>`
      select * from faucet.claims
      where status = 'sent' or status = 'sending'
      order by created_at limit 500`;
    const byHash = new Map<string, ClaimRow[]>();
    const stale: ClaimRow[] = [];
    for (const c of open) {
      if (c.tx_hash) byHash.set(c.tx_hash, [...(byHash.get(c.tx_hash) ?? []), c]);
      // picked but never broadcast (a crash between pick and broadcast)
      else if (this.now() - c.updated_at.getTime() > UNKNOWN_TX_GRACE_MS) stale.push(c);
    }
    if (stale.length) {
      log.warn({ claims: stale.length }, 'claims stuck in sending without a hash: re-queued');
      await this.requeueOrFail(stale);
    }
    for (const [hash, claims] of byHash) {
      let r;
      try {
        r = await chain.getTx(hash);
      } catch (e) {
        log.warn({ hash, err: e instanceof Error ? e.message : String(e) }, 'tx lookup failed');
        continue;
      }
      if (!r) {
        const sentAt = Math.min(...claims.map((c) => (c.sent_at ?? c.updated_at).getTime()));
        if (this.now() - sentAt > UNKNOWN_TX_GRACE_MS) {
          log.warn({ hash, claims: claims.length }, 'tx never landed: re-queued');
          await this.requeueOrFail(claims);
        }
        continue;
      }
      if (r.code === 0) {
        await sql`
          update faucet.claims set status = 'confirmed', height = ${r.height}, error = null, updated_at = now()
          where tx_hash = ${hash} and status in ('sent', 'sending')`;
        metrics.paid.inc({ status: 'confirmed' }, claims.length);
        continue;
      }
      metrics.sendErrors.inc();
      log.warn({ hash, codespace: r.codespace, code: r.code }, 'faucet batch failed in DeliverTx');
      await this.rejected(claims, failureText(r.codespace, r.code));
    }
  }

  private async requeueOrFail(claims: ClaimRow[]): Promise<void> {
    const { sql, metrics } = this.d;
    for (const c of claims) {
      if (c.attempts < MAX_ATTEMPTS) {
        await sql`update faucet.claims set status = 'queued', tx_hash = null, updated_at = now() where id = ${c.id}`;
        continue;
      }
      await sql.begin(async (tx) => {
        await tx`
          update faucet.claims set status = 'failed', updated_at = now(),
            error = 'The transfer did not reach the chain. Claim again later.'
          where id = ${c.id}`;
        await releaseClaim(tx, c.id);
      });
      metrics.paid.inc({ status: 'failed' });
    }
  }
}
