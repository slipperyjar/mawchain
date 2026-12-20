/**
 * On-chain quest checks for `/internal/quests/check` (02 §12, used by P17). Every quest type reads
 * the indexer tables (stake reads the chain's staking REST, because delegations are state, not
 * events). Params are JSON; every type accepts `since` (Unix ms) to count only later activity.
 *
 * Money stays BigInt; `progress`/`target` of value quests are whole DEGEN (floored progress,
 * ceiled target) so they fit a JSON number. `done` is decided on base units.
 */
import { z } from 'zod';
import { DENOM } from '@degen/config';
import { addressKind, toValoper } from '@degen/sdk/address';
import { restGetAll } from '@degen/service-shared';
import { AppIdSchema } from '@degen/service-shared/schemas';
import type { Deps } from './context.ts';
import { badRequest } from './errors.ts';

export const QUEST_TYPES = [
  'swap_volume',
  'swap_count',
  'curve_buy_count',
  'launch_token',
  'token_graduated',
  'add_liquidity',
  'bridge_in',
  'bridge_out',
  'nft_mint',
  'nft_trade',
  'name_register',
  'stake',
  'validator_active',
  'use_app',
] as const;
export type QuestType = (typeof QUEST_TYPES)[number];

export interface QuestResult {
  done: boolean;
  progress: number;
  target: number;
  evidence: string[];
}

const zAmount = z.string().regex(/^(0|[1-9]\d{0,40})$/, 'must be an integer amount in base units');
const zCount = z.number().int().min(1).max(1_000_000);
const since = { since: z.number().int().min(0).optional() };

export const QUEST_PARAMS = {
  swap_volume: z.object({ min: zAmount, minTrade: zAmount.optional(), ...since }).strict(),
  swap_count: z
    .object({ count: zCount.default(1), minTrade: zAmount.optional(), ...since })
    .strict(),
  curve_buy_count: z
    .object({
      count: zCount.optional(),
      distinct: zCount.optional(),
      minTrade: zAmount.optional(),
      ...since,
    })
    .strict(),
  launch_token: z.object({ count: zCount.default(1), ...since }).strict(),
  token_graduated: z.object({ count: zCount.default(1), ...since }).strict(),
  add_liquidity: z.object({ count: zCount.default(1), ...since }).strict(),
  bridge_in: z.object({ count: zCount.default(1), ...since }).strict(),
  bridge_out: z.object({ count: zCount.default(1), ...since }).strict(),
  nft_mint: z
    .object({ count: zCount.default(1), collection: z.string().max(128).optional(), ...since })
    .strict(),
  nft_trade: z
    .object({
      count: zCount.default(1),
      side: z.enum(['buy', 'sell', 'any']).default('any'),
      ...since,
    })
    .strict(),
  name_register: z
    .object({ count: zCount.default(1), primary: z.boolean().default(false), ...since })
    .strict(),
  stake: z.object({ min: zAmount.default('1') }).strict(),
  validator_active: z
    .object({
      days: z.number().int().min(1).max(365).default(7),
      uptime: z.number().int().min(1).max(100).default(95),
    })
    .strict(),
  use_app: z.object({ app: AppIdSchema, count: zCount.default(1), ...since }).strict(),
} satisfies Record<QuestType, z.ZodType>;

const UNIT = 10n ** BigInt(DENOM.exponent);
const wholeFloor = (v: bigint) => Number(v / UNIT);
const wholeCeil = (v: bigint) => Number((v + UNIT - 1n) / UNIT);
const ts = (ms: number | undefined) => new Date(ms ?? 0);
const EVIDENCE_MAX = 10;

const counted = (n: number, target: number, evidence: string[]): QuestResult => ({
  done: n >= target,
  progress: Math.min(n, target),
  target,
  evidence: evidence.slice(0, EVIDENCE_MAX),
});

export function parseQuest(
  quest: string,
  rawParams: string | undefined,
): { type: QuestType; params: Record<string, unknown> } {
  if (!(QUEST_TYPES as readonly string[]).includes(quest))
    throw badRequest(`unknown quest type "${quest}"`);
  const type = quest as QuestType;
  let json: unknown = {};
  if (rawParams) {
    try {
      json = JSON.parse(rawParams);
    } catch {
      throw badRequest('params must be JSON');
    }
  }
  const res = QUEST_PARAMS[type].safeParse(json ?? {});
  if (!res.success)
    throw badRequest(
      `params: ${res.error.issues[0]?.path.join('.') || 'value'}: ${res.error.issues[0]?.message ?? 'invalid'}`,
    );
  return { type, params: res.data as Record<string, unknown> };
}

export async function checkQuest(
  d: Deps,
  address: string,
  type: QuestType,
  p: Record<string, unknown>,
): Promise<QuestResult> {
  const { sql } = d;
  const from = ts(p.since as number | undefined);
  const native = DENOM.base;
  switch (type) {
    case 'swap_volume':
    case 'swap_count': {
      // AMM swaps of the address, valued on their DEGEN side; swaps of a coin by its own creator
      // are wash and never count (P17 §4). A multi-hop route counts each DEGEN-side hop.
      const minTrade = BigInt((p.minTrade as string | undefined) ?? '0');
      const rows = await sql<Array<{ tx_hash: string; value: string }>>`
        select s.tx_hash, (case when s.denom_in = ${native} then s.amount_in else s.amount_out end)::text as value
        from pool_swaps s
        where s.sender = ${address} and s.ts >= ${from}
          and (s.denom_in = ${native} or s.denom_out = ${native})
          and not exists (select 1 from tokens t where t.denom in (s.denom_in, s.denom_out) and t.creator = ${address})
        order by s.height desc`;
      const ok = rows.filter((r) => BigInt(r.value) >= minTrade);
      if (type === 'swap_count') {
        const txs = [...new Set(ok.map((r) => r.tx_hash))];
        return counted(txs.length, p.count as number, txs);
      }
      const total = ok.reduce((a, r) => a + BigInt(r.value), 0n);
      const min = BigInt(p.min as string);
      return {
        done: total >= min,
        progress: Math.min(wholeFloor(total), wholeCeil(min)),
        target: wholeCeil(min),
        evidence: [...new Set(ok.map((r) => r.tx_hash))].slice(0, EVIDENCE_MAX),
      };
    }
    case 'curve_buy_count': {
      const minTrade = (p.minTrade as string | undefined) ?? '0';
      const rows = await sql<Array<{ ta: string; tx_hash: string }>>`
        select tr.ta, tr.tx_hash from trades tr
        where tr.trader = ${address} and tr.venue = 'curve' and tr.side = 'buy' and tr.ts >= ${from}
          and tr.quote_amount >= ${minTrade}::numeric
          and not exists (select 1 from tokens t where t.ta = tr.ta and t.creator = ${address})
        order by tr.ts desc`;
      if (p.distinct !== undefined) {
        const tas = [...new Set(rows.map((r) => r.ta))];
        return counted(tas.length, p.distinct as number, tas);
      }
      return counted(
        rows.length,
        (p.count as number | undefined) ?? 1,
        rows.map((r) => r.tx_hash),
      );
    }
    case 'launch_token': {
      const rows = await sql<Array<{ ta: string }>>`
        select ta from tokens where creator = ${address} and created_at >= ${from} order by created_height desc`;
      return counted(
        rows.length,
        p.count as number,
        rows.map((r) => r.ta),
      );
    }
    case 'token_graduated': {
      const rows = await sql<Array<{ ta: string }>>`
        select c.ta from curves c join tokens t on t.ta = c.ta
        where t.creator = ${address} and c.graduated_at is not null and c.graduated_at >= ${from}
        order by c.graduated_at desc`;
      return counted(
        rows.length,
        p.count as number,
        rows.map((r) => r.ta),
      );
    }
    case 'add_liquidity': {
      const rows = await sql<Array<{ tx_hash: string }>>`
        select tx_hash from liquidity_events
        where sender = ${address} and kind in ('create', 'add') and ts >= ${from} order by height desc`;
      return counted(
        rows.length,
        p.count as number,
        rows.map((r) => r.tx_hash),
      );
    }
    case 'bridge_in':
    case 'bridge_out': {
      const rows = await sql<Array<{ tx_hash: string }>>`
        select tx_hash from activity
        where address = ${address} and kind = ${type} and success and ts >= ${from} order by height desc`;
      return counted(
        rows.length,
        p.count as number,
        rows.map((r) => r.tx_hash),
      );
    }
    case 'nft_mint': {
      const collection = p.collection as string | undefined;
      if (collection !== undefined && addressKind(collection) !== 'ta')
        throw badRequest('params.collection must be a collection address');
      const rows = await sql<Array<{ tx_hash: string }>>`
        select tx_hash from nft_activity
        where kind = 'mint' and to_addr = ${address} and ts >= ${from} ${collection ? sql`and collection = ${collection}` : sql``}
        order by height desc`;
      return counted(
        rows.length,
        p.count as number,
        rows.map((r) => r.tx_hash),
      );
    }
    case 'nft_trade': {
      const side = p.side as 'buy' | 'sell' | 'any';
      const who =
        side === 'buy'
          ? sql`buyer = ${address}`
          : side === 'sell'
            ? sql`seller = ${address}`
            : sql`(buyer = ${address} or seller = ${address})`;
      const rows = await sql<Array<{ tx_hash: string }>>`
        select tx_hash from nft_sales where ${who} and buyer <> seller and ts >= ${from} order by height desc`;
      return counted(
        rows.length,
        p.count as number,
        rows.map((r) => r.tx_hash),
      );
    }
    case 'name_register': {
      const rows = await sql<Array<{ name: string; tx_hash: string }>>`
        select name, tx_hash from name_registrations where owner = ${address} and ts >= ${from} order by height desc`;
      const target = p.count as number;
      if (!p.primary)
        return counted(
          rows.length,
          target,
          rows.map((r) => `${r.name}:${r.tx_hash}`),
        );
      const [prim] = await sql<Array<{ name: string }>>`
        select p.name from name_primary p join names n on n.name = p.name and n.owner = p.address
        where p.address = ${address} and n.expires_at > now()`;
      // primary counts as the final step: progress reaches target only with a primary name set
      const n = Math.min(rows.length, prim ? target : Math.max(0, target - 1));
      return {
        done: rows.length >= target && !!prim,
        progress: n,
        target,
        evidence: [
          ...(prim ? [`primary:${prim.name}`] : []),
          ...rows.map((r) => `${r.name}:${r.tx_hash}`),
        ].slice(0, EVIDENCE_MAX),
      };
    }
    case 'stake': {
      const list = await restGetAll<{
        delegation: { validator_address: string };
        balance: { denom: string; amount: string };
      }>(d.env.restUrl, `/cosmos/staking/v1beta1/delegations/${address}`, 'delegation_responses', {
        pageSize: 100,
      });
      const mine = list.filter((x) => x.balance.denom === native && BigInt(x.balance.amount) > 0n);
      const total = mine.reduce((a, x) => a + BigInt(x.balance.amount), 0n);
      const min = BigInt(p.min as string);
      return {
        done: total >= min && mine.length > 0,
        progress: Math.min(wholeFloor(total), wholeCeil(min)),
        target: wholeCeil(min),
        evidence: mine.map((x) => x.delegation.validator_address).slice(0, EVIDENCE_MAX),
      };
    }
    case 'validator_active':
      return validatorActive(d, address, p.days as number, p.uptime as number);
    case 'use_app': {
      const rows = await sql<Array<{ hash: string }>>`
        select hash from txs where signer = ${address} and app = ${p.app as string} and code = 0 and time >= ${from}
        order by height desc limit 1000`;
      return counted(
        rows.length,
        p.count as number,
        rows.map((r) => r.hash),
      );
    }
  }
}

/**
 * Active validator for `days` days with ≥ `uptime`% signed blocks: bonded, not jailed, signing
 * since at least `days` ago (first signed 100-block bucket), and uptime over the window ≥ target.
 * progress = whole days of the window covered (capped at `days`).
 */
async function validatorActive(
  d: Deps,
  address: string,
  days: number,
  uptime: number,
): Promise<QuestResult> {
  const operator = toValoper(address);
  const [v] = await d.sql<Array<{ cons_address: string | null; status: string; jailed: boolean }>>`
    select cons_address, status, jailed from validators where operator = ${operator}`;
  if (!v?.cons_address) return { done: false, progress: 0, target: days, evidence: [] };
  const windowStart = new Date(Date.now() - days * 86_400_000);
  const [w] = await d.sql<
    Array<{ start_h: number | null; first_bucket: number | null; first_time: Date | null }>
  >`
    select (select min(height) from blocks where time >= ${windowStart})::bigint as start_h,
      fb.bucket as first_bucket,
      (select time from blocks where height = greatest(fb.bucket * 100, 1)) as first_time
    from (select min(bucket) as bucket from validator_signing where cons_address = ${v.cons_address} and signed > 0) fb`;
  if (w?.first_bucket === null || w?.first_bucket === undefined || !w.first_time)
    return { done: false, progress: 0, target: days, evidence: [operator] };
  const fromBucket = Math.floor(Math.max(0, (w.start_h ?? 1) - 1) / 100);
  const [u] = await d.sql<Array<{ signed: number; total: number }>>`
    select coalesce(sum(signed) filter (where cons_address = ${v.cons_address}), 0)::int as signed,
      coalesce(sum(signed) filter (where cons_address = '*'), 0)::int as total
    from validator_signing where bucket >= ${fromBucket} and cons_address in (${v.cons_address}, '*')`;
  const signed = u?.signed ?? 0;
  const total = u?.total ?? 0;
  const coveredDays = Math.floor((Date.now() - w.first_time.getTime()) / 86_400_000);
  const uptimeOk = total > 0 && signed * 100 >= uptime * total;
  const pctBps = total > 0 ? Math.floor((Math.min(signed, total) * 10_000) / total) : 0;
  return {
    done: v.status === 'bonded' && !v.jailed && coveredDays >= days && uptimeOk,
    progress: Math.min(coveredDays, days),
    target: days,
    evidence: [
      operator,
      `uptime:${(pctBps / 100).toFixed(2)}%`,
      `status:${v.jailed ? 'jailed' : v.status}`,
    ],
  };
}
