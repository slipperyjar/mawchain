/**
 * Claim limits (P09 §2, 02 §3.1), all in Postgres (`faucet.limits`, primary key `(kind, key)`):
 *
 *   x        1 claim per X account per cooldown (rolling)
 *   address  1 claim per address per cooldown (rolling)
 *   ip       FAUCET_IP_PER_DAY per IP per 24 h (soft: a shared NAT is not a farm)
 *   global   FAUCET_GLOBAL_PER_HOUR in total per hour
 *
 * `reserveClaim` inserts the claim and takes every slot in ONE transaction with conditional
 * upserts. Parallel claims of the same X account or address serialize on the row lock of that key:
 * the first commits, the others re-check the condition against its row and get nothing, so exactly
 * one succeeds. Any refusal rolls the whole transaction back, so a refused claim consumes nothing.
 * Keys are always taken in the same order (x, address, ip, global), so there is no deadlock.
 */
import type { FaucetDenyReason } from '@degen/types';
import type { Db, Sql, TxSql } from '@degen/service-shared';
import type { ClaimRow } from './db.ts';

export type LimitKind = 'x' | 'address' | 'ip' | 'global';

export interface LimitRules {
  cooldownMs: number;
  ipPerDay: number;
  globalPerHour: number;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const GLOBAL_KEY = 'all';

interface Slot {
  kind: LimitKind;
  key: string;
  max: number;
  windowMs: number;
  reason: FaucetDenyReason;
}

export function slotsFor(
  rules: LimitRules,
  who: { xUserId: string | null; address: string; ip: string },
): Slot[] {
  const slots: Slot[] = [];
  if (who.xUserId)
    slots.push({
      kind: 'x',
      key: who.xUserId,
      max: 1,
      windowMs: rules.cooldownMs,
      reason: 'COOLDOWN',
    });
  slots.push(
    { kind: 'address', key: who.address, max: 1, windowMs: rules.cooldownMs, reason: 'COOLDOWN' },
    { kind: 'ip', key: who.ip, max: rules.ipPerDay, windowMs: DAY, reason: 'IP_LIMIT' },
    {
      kind: 'global',
      key: GLOBAL_KEY,
      max: rules.globalPerHour,
      windowMs: HOUR,
      reason: 'GLOBAL_LIMIT',
    },
  );
  return slots;
}

export class LimitHit extends Error {
  constructor(
    readonly reason: FaucetDenyReason,
    readonly retryAt: number,
  ) {
    super(reason);
  }
}

/** Takes one slot or throws LimitHit (which rolls the surrounding transaction back). */
async function take(tx: TxSql, s: Slot, now: Date, claimId: string): Promise<void> {
  const cutoff = new Date(now.getTime() - s.windowMs);
  const rows = await tx<Array<{ count: number }>>`
    insert into faucet.limits as l (kind, key, window_start, count, claim_id)
    values (${s.kind}, ${s.key}, ${now}, 1, ${claimId})
    on conflict (kind, key) do update set
      window_start = case when l.window_start <= ${cutoff} then excluded.window_start else l.window_start end,
      count = case when l.window_start <= ${cutoff} then 1 else l.count + 1 end,
      claim_id = excluded.claim_id
    where l.window_start <= ${cutoff} or l.count < ${s.max}
    returning l.count`;
  if (rows.length > 0) return;
  const [cur] = await tx<Array<{ window_start: Date }>>`
    select window_start from faucet.limits where kind = ${s.kind} and key = ${s.key}`;
  throw new LimitHit(s.reason, (cur?.window_start.getTime() ?? now.getTime()) + s.windowMs);
}

export interface NewClaim {
  address: string;
  xUserId: string | null;
  ip: string;
  amount: bigint;
  bonus: boolean;
}

/**
 * Inserts a `queued` claim and takes all its limit slots atomically.
 * Resolves with the row, or rejects with LimitHit (nothing was written).
 */
export async function reserveClaim(
  sql: Sql,
  rules: LimitRules,
  c: NewClaim,
  now = new Date(),
): Promise<ClaimRow> {
  return (await sql.begin(async (tx) => {
    const [row] = await tx<ClaimRow[]>`
      insert into faucet.claims (address, x_user_id, ip, amount, bonus, status, created_at, updated_at)
      values (${c.address}, ${c.xUserId}, ${c.ip}, ${c.amount.toString()}, ${c.bonus}, 'queued', ${now}, ${now})
      returning *`;
    if (!row) throw new Error('claim insert returned nothing');
    for (const s of slotsFor(rules, c)) await take(tx, s, now, row.id);
    return row;
  })) as ClaimRow;
}

/** A claim that finally failed on chain gives its X and address slots back (not ip/global). */
export async function releaseClaim(db: Db, claimId: string): Promise<number> {
  const rows = await db`
    delete from faucet.limits where claim_id = ${claimId} and kind in ('x', 'address') returning kind`;
  return rows.length;
}

export interface LimitState {
  /** When the cooldown of the X account or the address ends (null: no cooldown). */
  nextClaimAt: number | null;
  /** First refusal among the slots, without taking anything. */
  hit: LimitHit | null;
}

/** Read-only check of the same rules (`GET /me` and the fast path before the captcha). */
export async function peekLimits(
  db: Db,
  rules: LimitRules,
  who: { xUserId: string | null; address: string; ip: string },
  now = new Date(),
): Promise<LimitState> {
  const slots = slotsFor(rules, who);
  const rows = await db<Array<{ kind: LimitKind; key: string; window_start: Date; count: number }>>`
    select l.kind, l.key, l.window_start, l.count from faucet.limits l
    join unnest(${slots.map((s) => s.kind)}::text[], ${slots.map((s) => s.key)}::text[]) as q(kind, key)
      on q.kind = l.kind and q.key = l.key`;
  let nextClaimAt: number | null = null;
  let hit: LimitHit | null = null;
  for (const s of slots) {
    const r = rows.find((x) => x.kind === s.kind && x.key === s.key);
    if (!r) continue;
    const end = r.window_start.getTime() + s.windowMs;
    if (end <= now.getTime()) continue;
    if ((s.kind === 'x' || s.kind === 'address') && r.count >= s.max)
      nextClaimAt = Math.max(nextClaimAt ?? 0, end);
    if (r.count >= s.max && !hit) hit = new LimitHit(s.reason, end);
  }
  return { nextClaimAt, hit };
}

/** Claims left in the current global hour. */
export async function globalRemaining(
  db: Db,
  rules: LimitRules,
  now = new Date(),
): Promise<number> {
  const [r] = await db<Array<{ window_start: Date; count: number }>>`
    select window_start, count from faucet.limits where kind = 'global' and key = ${GLOBAL_KEY}`;
  if (!r || r.window_start.getTime() + HOUR <= now.getTime()) return rules.globalPerHour;
  return Math.max(0, rules.globalPerHour - r.count);
}
