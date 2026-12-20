/**
 * Season badges (P17 §5): soulbound x/nftlaunch collections (`transferable=false`,
 * `admin_mint=true`) created by the minter key. A claim checks the criteria on the server, queues
 * one `badge_claims` row per (address, badge) and mints it with `MsgAdminMint`. The row makes the
 * request idempotent: a second claim never mints a second NFT.
 *
 * One minter at a time holds the `minter_lease` row (the key's sequence). Rows move
 * `queued → sending (tx hash recorded right before the broadcast) → minted`; a refused tx puts its
 * rows back in the queue and the next round mints them one by one, so one bad recipient cannot
 * sink the others; after three refusals a row is `failed` (a new claim re-queues it). A `sending`
 * row whose tx the chain never saw goes back to the queue after 90 s.
 */
import { randomUUID } from 'node:crypto';
import { APP_URLS, type DegenEnv } from '@degen/config';
import { TxError } from '@degen/sdk/errors';
import type { BadgeClaimStatus, BadgeCriterion, BadgeView } from '@degen/types';
import { fill } from './catalog.ts';
import { loadTuning } from './config.ts';
import { activeSeason, isHeld, profileOf, takeRate, type Caller, type Deps } from './core.ts';
import { num } from './db.ts';
import { missingBadges } from './env.ts';
import { conflict, forbidden, HttpError, notConfigured, notFound } from './http.ts';
import { MAX_RECIPIENTS, type MintBatch, type Minter } from './minter.ts';

export interface BadgeRow {
  id: string;
  season_id: string;
  collection: string | null;
  symbol: string;
  title: string;
  description: string;
  criteria: Record<string, unknown>;
  sort: number;
}

export interface Facts {
  onchain: number;
  points: number;
  referrals: number;
  streak: number;
  quests: string[];
}

export const NO_FACTS: Facts = { onchain: 0, points: 0, referrals: 0, streak: 0, quests: [] };

const LABELS: Record<string, string> = {
  onchain: 'On-chain quests',
  points: 'Season points',
  referrals: 'Qualified invites',
  streak: 'Daily streak',
  quests: 'Required quests',
};

const count = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;

/** Every key of `criteria` must hold. Unknown keys never hold (a typo must not hand out badges). */
export function evaluate(criteria: Record<string, unknown>, f: Facts): BadgeCriterion[] {
  return Object.entries(criteria).map(([key, need]): BadgeCriterion => {
    const label = LABELS[key] ?? key;
    if (key === 'quests') {
      const ids = Array.isArray(need) ? need.filter((x): x is string => typeof x === 'string') : [];
      const have = ids.filter((id) => f.quests.includes(id)).length;
      return { key, label, have, need: ids.length, ok: ids.length > 0 && have === ids.length };
    }
    const n = count(need);
    const have =
      key === 'onchain'
        ? f.onchain
        : key === 'points'
          ? f.points
          : key === 'referrals'
            ? f.referrals
            : key === 'streak'
              ? f.streak
              : 0;
    return { key, label, have, need: n ?? 0, ok: n !== null && key in LABELS && have >= n };
  });
}

/** Where the badge art and metadata are served: this app's own functions. */
function badgeBase(env: DegenEnv): string {
  return `${APP_URLS[env].quests.replace(/\/+$/, '')}/api/badges`;
}

/** On chain only `https` URIs are valid (01 §10): localnet collections point at the testnet host. */
export function chainBadgeBase(env: DegenEnv): string {
  return badgeBase(env === 'local' ? 'testnet' : env);
}

export const badgeImage = (env: DegenEnv, id: string) => `${badgeBase(env)}/${id}/image.svg`;

async function seasonBadges(d: Deps, seasonId: string): Promise<BadgeRow[]> {
  return d.sql<BadgeRow[]>`
    select id, season_id, collection, symbol, title, description, criteria, sort
      from badges where season_id = ${seasonId} and active order by sort, id`;
}

export async function factsOf(d: Deps, address: string, seasonId: string): Promise<Facts> {
  const [r] = await d.sql<
    Array<{
      o_onchain: number;
      o_points: string;
      o_referrals: number;
      o_streak: number;
      o_quests: string[];
    }>
  >`select * from badge_facts(${address}, ${seasonId})`;
  if (!r) return NO_FACTS;
  return {
    onchain: r.o_onchain,
    points: num(r.o_points),
    referrals: r.o_referrals,
    streak: r.o_streak,
    quests: r.o_quests,
  };
}

interface ClaimRow {
  badge_id: string;
  status: BadgeClaimStatus;
  tx_hash: string | null;
  error: string | null;
}

function toView(
  env: DegenEnv,
  b: BadgeRow,
  facts: Facts | null,
  claim: ClaimRow | undefined,
): BadgeView {
  const criteria = evaluate(b.criteria, facts ?? NO_FACTS);
  return {
    id: b.id,
    title: fill(b.title),
    description: fill(b.description),
    image: badgeImage(env, b.id),
    collection: b.collection,
    criteria,
    eligible: facts !== null && criteria.length > 0 && criteria.every((c) => c.ok),
    claim: claim ? { status: claim.status, txHash: claim.tx_hash, error: claim.error } : null,
  };
}

async function claimsOf(d: Deps, address: string): Promise<Map<string, ClaimRow>> {
  const rows = await d.sql<ClaimRow[]>`
    select badge_id, status, tx_hash, error from badge_claims where address = ${address}`;
  return new Map(rows.map((r) => [r.badge_id, r]));
}

export async function listBadges(d: Deps, caller: Caller): Promise<BadgeView[]> {
  const season = await activeSeason(d.sql);
  if (!season) return [];
  const badges = await seasonBadges(d, season.id);
  const profile = caller.address ? await profileOf(d.sql, caller.address) : null;
  const facts = profile ? await factsOf(d, profile.address, season.id) : null;
  const claims = profile ? await claimsOf(d, profile.address) : new Map<string, ClaimRow>();
  return badges.map((b) => toView(d.env.env, b, facts, claims.get(b.id)));
}

export async function claimBadge(
  d: Deps,
  caller: Caller,
  id: string,
  minter: () => Minter,
): Promise<BadgeView> {
  if (!caller.address) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in first.', 'NO_SESSION');
  const address = caller.address;
  const missing = missingBadges(d.env);
  if (missing.length) throw notConfigured('Badge minting', missing);
  const t = await loadTuning(d.sql);
  await takeRate(d, caller, t, { key: `b:${address}`, limit: t.rateBadgePerHour, windowSec: 3600 });
  const profile = await profileOf(d.sql, address);
  if (!profile) throw conflict('Link X and join the campaign first.', 'NO_PROFILE');
  const season = await activeSeason(d.sql);
  if (!season) throw conflict('No season is running right now.', 'NO_SEASON');
  if (!/^[a-z0-9-]{1,48}$/.test(id)) throw notFound('No such badge.');
  const badge = (await seasonBadges(d, season.id)).find((b) => b.id === id);
  if (!badge) throw notFound('No such badge.');
  if (!badge.collection) throw notConfigured('This badge', ['its collection (badges:create)']);
  if (isHeld(profile.flags)) throw forbidden('Your address is held for a manual review.', 'REVIEW');
  const existing = (await claimsOf(d, address)).get(id);
  if (!existing || existing.status === 'failed') {
    const facts = await factsOf(d, address, season.id);
    const criteria = evaluate(badge.criteria, facts);
    if (!criteria.length || !criteria.every((c) => c.ok))
      throw forbidden('Not earned yet.', 'NOT_ELIGIBLE');
    await d.sql`select * from claim_badge(${address}, ${id})`;
  }
  await drainBadges(d, minter, { budgetMs: 7000 });
  const facts = await factsOf(d, address, season.id);
  return toView(d.env.env, badge, facts, (await claimsOf(d, address)).get(id));
}

// ------------------------------------------------------------------ the mint queue

const LEASE_SEC = 60;
const MAX_ATTEMPTS = 3;
export const UNKNOWN_TX_GRACE_MS = 90_000;

interface QueuedRow {
  address: string;
  badge_id: string;
  collection: string;
}

export function batchesOf(rows: QueuedRow[]): MintBatch[] {
  const by = new Map<string, string[]>();
  for (const r of rows) by.set(r.collection, [...(by.get(r.collection) ?? []), r.address]);
  return [...by.entries()].map(([collection, recipients]) => ({ collection, recipients }));
}

const errorText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(/\p{Cc}/gu, ' ').slice(0, 300);

async function recoverSending(d: Deps, m: Minter): Promise<void> {
  const rows = await d.sql<Array<{ tx_hash: string | null; stale: boolean }>>`
    select tx_hash, bool_and(updated_at < now() - make_interval(secs => ${UNKNOWN_TX_GRACE_MS / 1000})) as stale
      from badge_claims where status = 'sending' group by tx_hash`;
  for (const r of rows) {
    const code = r.tx_hash ? await m.txCode(r.tx_hash) : null;
    if (code === 0) {
      await d.sql`update badge_claims set status = 'minted', error = null, updated_at = now()
                   where status = 'sending' and tx_hash = ${r.tx_hash}`;
    } else if (code !== null || r.stale) {
      const why = code !== null ? `the chain refused the mint (code ${code})` : 'the mint was lost';
      await d.sql`
        update badge_claims
           set status = case when attempts >= ${MAX_ATTEMPTS} then 'failed' else 'queued' end,
               error = ${why}, updated_at = now()
         where status = 'sending' and tx_hash is not distinct from ${r.tx_hash}`;
    }
  }
}

export interface DrainResult {
  ran: boolean;
  minted: number;
}

/**
 * Mints queued badge claims while the lease and the time budget last. Safe to call from any
 * function at any time: without the lease it returns at once.
 */
export async function drainBadges(
  d: Deps,
  makeMinter: () => Minter,
  opts: { budgetMs: number },
): Promise<DrainResult> {
  const holder = randomUUID();
  const started = d.now();
  const [lease] = await d.sql`
    update minter_lease set holder = ${holder}, until = now() + make_interval(secs => ${LEASE_SEC})
     where id = 1 and (until < now() or holder = ${holder}) returning id`;
  if (!lease) return { ran: false, minted: 0 };
  let minted = 0;
  try {
    const m = makeMinter();
    await recoverSending(d, m);
    let size = MAX_RECIPIENTS;
    while (d.now() - started < opts.budgetMs) {
      const rows = await d.sql<QueuedRow[]>`
        select c.address, c.badge_id, b.collection
          from badge_claims c join badges b on b.id = c.badge_id
         where c.status = 'queued' and b.collection is not null
         order by c.created_at limit ${size}`;
      if (!rows.length) break;
      const keys = rows.map((r) => `${r.address}|${r.badge_id}`);
      let hashWrite: Promise<unknown> = Promise.resolve();
      try {
        const r = await m.mint(batchesOf(rows), (hash) => {
          hashWrite = d.sql`
            update badge_claims set status = 'sending', tx_hash = ${hash}, attempts = attempts + 1,
                   updated_at = now()
             where status = 'queued' and address || '|' || badge_id = any(${keys})`;
        });
        await hashWrite;
        await d.sql`
          update badge_claims set status = 'minted', tx_hash = ${r.txHash}, error = null,
                 updated_at = now()
           where address || '|' || badge_id = any(${keys}) and status in ('queued', 'sending')`;
        minted += rows.length;
      } catch (e) {
        await hashWrite.catch(() => undefined);
        if (!(e instanceof TxError)) {
          // outcome unknown (network, timeout): the rows stay `sending`; recoverSending decides later
          d.log(`quests: badge mint outcome unknown: ${errorText(e)}`);
          break;
        }
        // a refused batch is retried one claim per tx; a refused single claim counts an attempt
        const solo = rows.length === 1;
        await d.sql`
          update badge_claims
             set status = case when ${solo} and attempts >= ${MAX_ATTEMPTS} then 'failed' else 'queued' end,
                 attempts = case when status = 'queued' then attempts + 1 else attempts end,
                 error = ${errorText(e)}, updated_at = now()
           where address || '|' || badge_id = any(${keys}) and status in ('queued', 'sending')`;
        if (!solo) size = 1;
      }
    }
  } finally {
    await d.sql`update minter_lease set holder = null, until = 'epoch'
                 where id = 1 and holder = ${holder}`;
  }
  return { ran: true, minted };
}
