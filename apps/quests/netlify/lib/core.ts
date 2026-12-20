/**
 * The campaign rules (P17 §1–§4) on top of the SQL functions: profiles with a one-time referrer,
 * quest state, open → verify for every check type, daily check-in, leaderboard and referrals.
 *
 * The client only names the quest it wants verified. Proof comes from the server side: the Indexer's
 * internal checks for on-chain quests, its address meta for X and funding, the database clock for
 * timers, and the post URL (handle = linked X) for link quests. Every credit is a ledger row with an
 * idempotency key (0002_functions.sql).
 */
import { createHmac } from 'node:crypto';
import type {
  DailyResult,
  Leaderboard,
  QuestSeason,
  QuestsMe,
  QuestsState,
  QuestVerifyResult,
  QuestView,
  Referrals,
} from '@degen/types';
import {
  isAvailable,
  refLink,
  toView,
  type ProgressRow,
  type QuestRow,
  type ViewContext,
} from './catalog.ts';
import { loadTuning, type Tuning } from './config.ts';
import { num, type Sql } from './db.ts';
import type { QuestsEnv } from './env.ts';
import { badRequest, conflict, forbidden, HttpError, notFound, rateLimited } from './http.ts';
import {
  INDEXER_TYPES,
  MIN_TRADE_TYPES,
  SINCE_TYPES,
  type AddressMeta,
  type Indexer,
  type QuestCheck,
} from './indexer.ts';
import { parsePostLink, sameHandle } from './xlink.ts';

export interface Deps {
  env: QuestsEnv;
  sql: Sql;
  indexer: Indexer;
  now: () => number;
  log: (msg: string) => void;
}

/** Who is calling: the session address (null when signed out) and a keyed hash of the IP. */
export interface Caller {
  address: string | null;
  ipKey: string;
}

export interface SeasonRow {
  id: string;
  name: string;
  starts_at: Date;
  ends_at: Date;
  active: boolean;
}

export interface ProfileRow {
  address: string;
  x_user_id: string | null;
  x_handle: string | null;
  x_created_at: Date | null;
  x_followers: number | null;
  ref_code: string;
  referrer: string | null;
  flags: { sybil?: unknown; review?: 'ok' | 'banned' };
}

// ------------------------------------------------------------------ helpers

export function ipKey(ip: string, secret: string): string {
  return createHmac('sha256', secret).update(`ip:${ip}`).digest('base64url').slice(0, 22);
}

/** Held for review: a cluster flag without an 'ok' verdict, or banned (same rule as SQL). */
export function isHeld(flags: ProfileRow['flags']): boolean {
  return flags.review === 'banned' || (flags.sybil !== undefined && flags.review !== 'ok');
}

const live = (s: SeasonRow, now: number) =>
  s.active && now >= s.starts_at.getTime() && now < s.ends_at.getTime();

export function seasonView(s: SeasonRow | null, now: number): QuestSeason | null {
  if (!s) return null;
  return {
    id: s.id,
    name: s.name,
    startsAt: s.starts_at.getTime(),
    endsAt: s.ends_at.getTime(),
    active: live(s, now),
  };
}

export async function activeSeason(sql: Sql): Promise<SeasonRow | null> {
  const [s] = await sql<SeasonRow[]>`
    select id, name, starts_at, ends_at, active from seasons where active limit 1`;
  return s ?? null;
}

async function seasonQuests(sql: Sql, seasonId: string): Promise<QuestRow[]> {
  return sql<QuestRow[]>`
    select id, season_id, grp, kind, title, description, action_url, params, reward, verification,
           repeatable, cooldown_h, min_wait_sec, active, sort, app
      from quests where season_id = ${seasonId} and active order by sort, id`;
}

async function questById(sql: Sql, id: string): Promise<QuestRow | null> {
  const [q] = await sql<QuestRow[]>`
    select id, season_id, grp, kind, title, description, action_url, params, reward, verification,
           repeatable, cooldown_h, min_wait_sec, active, sort, app
      from quests where id = ${id}`;
  return q ?? null;
}

export async function profileOf(sql: Sql, address: string): Promise<ProfileRow | null> {
  const [p] = await sql<ProfileRow[]>`
    select address, x_user_id, x_handle, x_created_at, x_followers, ref_code, referrer, flags
      from profiles where address = ${address}`;
  return p ?? null;
}

async function progressOf(
  sql: Sql,
  address: string,
  questIds: string[],
): Promise<Map<string, ProgressRow>> {
  if (questIds.length === 0) return new Map();
  const rows = await sql<ProgressRow[]>`
    select quest_id, opened_at, completed_at, count, progress, target
      from quest_progress where address = ${address} and quest_id = any(${questIds})`;
  return new Map(rows.map((r) => [r.quest_id, r]));
}

async function dailyOf(sql: Sql, address: string, now: number) {
  const today = new Date(now).toISOString().slice(0, 10);
  const rows = await sql<Array<{ day: string; streak: number }>>`
    select day::text as day, streak from daily
     where address = ${address} and day >= (${today}::date - 1) and day <= ${today}::date`;
  const t = rows.find((r) => r.day === today);
  const y = rows.find((r) => r.day !== today);
  return { checkedInToday: !!t, streak: t?.streak ?? y?.streak ?? 0 };
}

export async function meOf(
  d: Deps,
  profile: ProfileRow,
  season: SeasonRow | null,
): Promise<QuestsMe> {
  const now = d.now();
  const [rank] = season
    ? await d.sql<Array<{ o_rank: string | null; o_points: string }>>`
        select o_rank, o_points from my_rank(${profile.address}, ${season.id})`
    : [];
  const daily = await dailyOf(d.sql, profile.address, now);
  return {
    address: profile.address,
    xHandle: profile.x_handle,
    refCode: profile.ref_code,
    refLink: refLink(d.env.env, profile.ref_code),
    referrer: profile.referrer,
    points: num(rank?.o_points),
    rank: rank?.o_rank ? num(rank.o_rank) : null,
    streak: daily.streak,
    checkedInToday: daily.checkedInToday,
    held: isHeld(profile.flags),
  };
}

function nextWindow(now: number, windowSec: number): number {
  const w = windowSec * 1000;
  return Math.floor(now / w) * w + w;
}

/** Fixed-window limits in the database: per address and per IP hash (P17 §4). */
export async function takeRate(
  d: Deps,
  caller: Caller,
  t: Tuning,
  extra?: { key: string; limit: number; windowSec: number },
): Promise<void> {
  const checks: Array<[string, number, number]> = [[`i:${caller.ipKey}`, t.rateIpPerMin, 60]];
  if (caller.address) checks.push([`a:${caller.address}`, t.rateAddressPerMin, 60]);
  if (extra) checks.push([extra.key, extra.limit, extra.windowSec]);
  for (const [key, limit, windowSec] of checks) {
    const [r] = await d.sql<Array<{ ok: boolean }>>`
      select take_rate(${key}, ${limit}, ${windowSec}) as ok`;
    if (!r?.ok)
      throw rateLimited('Too many requests. Wait a moment.', nextWindow(d.now(), windowSec));
  }
}

function requireAddress(caller: Caller): string {
  if (!caller.address) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in first.', 'NO_SESSION');
  return caller.address;
}

async function requireProfile(d: Deps, address: string): Promise<ProfileRow> {
  const p = await profileOf(d.sql, address);
  if (!p) throw conflict('Link X and join the campaign first.', 'NO_PROFILE');
  return p;
}

async function requireLiveSeason(d: Deps): Promise<SeasonRow> {
  const s = await activeSeason(d.sql);
  if (!s || !live(s, d.now())) throw conflict('No season is running right now.', 'NO_SEASON');
  return s;
}

function viewContext(d: Deps, profile: ProfileRow | null, checkedInToday: boolean): ViewContext {
  return {
    env: d.env.env,
    now: d.now(),
    refCode: profile?.ref_code ?? null,
    held: profile ? isHeld(profile.flags) : false,
    checkedInToday,
  };
}

// ------------------------------------------------------------------ state

export async function getState(d: Deps, caller: Caller): Promise<QuestsState> {
  const now = d.now();
  const season = await activeSeason(d.sql);
  const rows = season
    ? (await seasonQuests(d.sql, season.id)).filter((q) => isAvailable(q, d.env.env))
    : [];
  const profile = caller.address ? await profileOf(d.sql, caller.address) : null;
  const me = profile ? await meOf(d, profile, season) : null;
  const progress = profile
    ? await progressOf(
        d.sql,
        profile.address,
        rows.map((q) => q.id),
      )
    : new Map();
  const ctx = viewContext(d, profile, me?.checkedInToday ?? false);
  return {
    season: seasonView(season, now),
    quests: rows.map((q) => toView(q, progress.get(q.id), ctx)),
    address: caller.address,
    me,
    now,
  };
}

async function viewOf(d: Deps, q: QuestRow, profile: ProfileRow): Promise<QuestView> {
  const progress = await progressOf(d.sql, profile.address, [q.id]);
  const daily = q.verification === 'daily' ? await dailyOf(d.sql, profile.address, d.now()) : null;
  return toView(q, progress.get(q.id), viewContext(d, profile, daily?.checkedInToday ?? false));
}

// ------------------------------------------------------------------ profile

const REF = /^[a-z0-9]{6,16}$/;

/**
 * Joins the campaign: needs a session and a linked X account (02 §6, read from the Indexer's address
 * meta). The referrer of `ref` is bound only when the profile is created; later calls refresh the X
 * data and never change it. Linking X is itself the first quest, credited here.
 */
export async function joinCampaign(
  d: Deps,
  caller: Caller,
  body: Record<string, unknown>,
): Promise<QuestsMe> {
  const address = requireAddress(caller);
  const t = await loadTuning(d.sql);
  await takeRate(d, caller, t);
  const rawRef = typeof body['ref'] === 'string' ? body['ref'].trim().toLowerCase() : null;
  const ref = rawRef && REF.test(rawRef) ? rawRef : null;
  const meta = await d.indexer.meta(address);
  if (!meta.x) throw forbidden('Link your X account first.', 'X_NOT_LINKED');
  const [r] = await d.sql<Array<{ o_result: string }>>`
    select o_result from ensure_profile(
      ${address}, ${meta.x.id}, ${meta.x.handle},
      ${meta.x.createdAt === null ? null : new Date(meta.x.createdAt)},
      ${meta.x.followers}, ${ref})`;
  if (r?.o_result === 'x_taken')
    throw conflict('This X account already joined with another address.', 'X_TAKEN');
  const season = await activeSeason(d.sql);
  if (season && live(season, d.now())) {
    const [linkX] = await d.sql<Array<{ id: string }>>`
      select id from quests
       where season_id = ${season.id} and active and verification = 'meta' and kind = 'x_linked'`;
    if (linkX)
      await d.sql`select * from complete_quest(${address}, ${linkX.id}, ${d.sql.json([`x:${meta.x.handle}`])})`;
  }
  const profile = await requireProfile(d, address);
  return meOf(d, profile, season);
}

// ------------------------------------------------------------------ quests

async function loadQuest(d: Deps, id: string, season: SeasonRow): Promise<QuestRow> {
  if (!/^[a-z0-9-]{1,48}$/.test(id)) throw notFound('No such quest.');
  const q = await questById(d.sql, id);
  if (!q || q.season_id !== season.id) throw notFound('No such quest.');
  if (!isAvailable(q, d.env.env)) throw conflict('This quest is not running.', 'INACTIVE');
  return q;
}

/** Starts the server timer of a quest (GO). Returns the card. */
export async function openQuest(d: Deps, caller: Caller, id: string): Promise<QuestView> {
  const address = requireAddress(caller);
  const t = await loadTuning(d.sql);
  await takeRate(d, caller, t);
  const profile = await requireProfile(d, address);
  const season = await requireLiveSeason(d);
  const q = await loadQuest(d, id, season);
  const [r] = await d.sql<Array<{ at: Date | null }>>`select open_quest(${address}, ${q.id}) as at`;
  if (!r?.at) throw conflict('This quest is not running.', 'INACTIVE');
  return viewOf(d, q, profile);
}

/**
 * Anti-sybil (P17 §4): the address's first funder must not have funded more than
 * `sybil_max_funded` addresses (allowlisted funders such as the faucet excepted). A hit flags the
 * profile for manual review; nothing is banned automatically.
 */
export async function clusterHold(
  d: Deps,
  profile: ProfileRow,
  meta: AddressMeta,
  t: Tuning,
): Promise<boolean> {
  if (profile.flags.review === 'ok') return false;
  if (isHeld(profile.flags)) return true;
  const funder = meta.firstFunder;
  if (!funder) return false;
  if (t.sybilFunderAllowlist.includes(funder) || t.faucetAddresses.includes(funder)) return false;
  const fm = await d.indexer.meta(funder);
  if (fm.fundedCount <= t.sybilMaxFunded) return false;
  await d.sql`select flag_profile(${profile.address}, ${d.sql.json({
    funder,
    funded: fm.fundedCount,
    at: d.now(),
  })})`;
  d.log(`quests: ${profile.address} held for review (funder ${funder} funded ${fm.fundedCount})`);
  return true;
}

/** Indexer params of an on-chain quest: the stored params + the season window + the trade floor. */
export function checkParams(
  q: QuestRow,
  season: SeasonRow,
  progress: ProgressRow | undefined,
  t: Tuning,
): Record<string, unknown> {
  const { allTime, ...p } = q.params as Record<string, unknown> & { allTime?: unknown };
  if (SINCE_TYPES.has(q.kind) && p['since'] === undefined && allTime !== true) {
    const last = q.repeatable && progress?.completed_at ? progress.completed_at.getTime() : 0;
    p['since'] = Math.max(season.starts_at.getTime(), last);
  }
  if (MIN_TRADE_TYPES.has(q.kind) && p['minTrade'] === undefined) p['minTrade'] = t.minTradeUdegen;
  return p;
}

/**
 * Badges are x/nftlaunch mints to the holder, so the indexer counts them as NFT mints. They must not
 * complete "Mint an NFT": badge mints sent in the quest window are taken off the count.
 */
export async function withoutBadgeMints(
  d: Deps,
  address: string,
  check: QuestCheck,
  params: Record<string, unknown>,
): Promise<QuestCheck> {
  if (params['collection'] !== undefined) return check;
  const since = typeof params['since'] === 'number' ? new Date(params['since']) : new Date(0);
  const rows = await d.sql<Array<{ tx_hash: string }>>`
    select tx_hash from badge_claims
     where address = ${address} and status in ('sending', 'minted') and tx_hash is not null
       and updated_at >= ${since}`;
  if (rows.length === 0) return check;
  const badgeTxs = new Set(rows.map((r) => r.tx_hash.toUpperCase()));
  const progress = Math.max(0, check.progress - rows.length);
  return {
    done: progress >= check.target,
    progress,
    target: check.target,
    evidence: check.evidence.filter((e) => !badgeTxs.has(e.toUpperCase())),
  };
}

async function refreshX(d: Deps, profile: ProfileRow, meta: AddressMeta): Promise<void> {
  if (!meta.x) return;
  await d.sql`
    update profiles set x_handle = ${meta.x.handle},
           x_created_at = ${meta.x.createdAt === null ? null : new Date(meta.x.createdAt)},
           x_followers = ${meta.x.followers}
     where address = ${profile.address} and x_user_id = ${meta.x.id}`;
}

interface Completion {
  o_result: string;
  o_credited: number;
  o_count: number;
  o_retry_at: Date | null;
}

async function complete(
  d: Deps,
  address: string,
  q: QuestRow,
  evidence: unknown,
  seen: number | null,
): Promise<Completion> {
  const [r] = await d.sql<Completion[]>`
    select o_result, o_credited, o_count, o_retry_at
      from complete_quest(${address}, ${q.id}, ${d.sql.json(evidence as never)}, ${seen})`;
  if (!r) throw new Error('complete_quest returned nothing');
  switch (r.o_result) {
    case 'credited':
    case 'already':
      return r;
    case 'wait':
      throw conflict(
        'Not yet: the timer is still running.',
        'WAIT',
        r.o_retry_at?.getTime() ?? null,
      );
    case 'not_opened':
      throw conflict('Press GO first.', 'NOT_OPENED');
    case 'cooldown':
      throw conflict('Done for now. Come back later.', 'COOLDOWN', r.o_retry_at?.getTime() ?? null);
    case 'no_profile':
      throw conflict('Link X and join the campaign first.', 'NO_PROFILE');
    default:
      throw conflict('This quest is not running.', 'INACTIVE');
  }
}

/** Verify: the server-side check of one quest for the caller, then the credit. */
export async function verifyQuest(
  d: Deps,
  caller: Caller,
  id: string,
  body: Record<string, unknown>,
): Promise<QuestVerifyResult> {
  const address = requireAddress(caller);
  const t = await loadTuning(d.sql);
  await takeRate(d, caller, t);
  let profile = await requireProfile(d, address);
  const season = await requireLiveSeason(d);
  const q = await loadQuest(d, id, season);
  const progress = (await progressOf(d.sql, address, [q.id])).get(q.id);
  const seen = progress?.count ?? 0;

  let outcome: QuestVerifyResult['outcome'] = 'progress';
  let credited = 0;
  const done = async (evidence: unknown) => {
    const r = await complete(d, address, q, evidence, seen);
    outcome = r.o_result === 'credited' ? 'credited' : 'already';
    credited = r.o_credited;
  };

  if (!q.repeatable && seen > 0) {
    outcome = 'already';
  } else if (q.verification === 'timer') {
    await done([]);
  } else if (q.verification === 'link') {
    const post = parsePostLink(body['url']);
    if (!post) throw badRequest('Paste the link to your post on X.', 'BAD_LINK');
    if (!profile.x_handle || !sameHandle(post.handle, profile.x_handle))
      throw forbidden(
        `The post must be from @${profile.x_handle ?? 'your linked account'}.`,
        'HANDLE_MISMATCH',
      );
    const [c] = await d.sql<Array<{ ok: boolean }>>`
      select claim_link(${address}, ${q.id}, ${post.statusId}) as ok`;
    if (!c?.ok) throw conflict('That post was already used.', 'LINK_USED');
    await done([post.url]);
  } else if (q.verification === 'meta') {
    const meta = await d.indexer.meta(address);
    await refreshX(d, profile, meta);
    const ok =
      q.kind === 'x_linked'
        ? !!meta.x
        : q.kind === 'faucet_funded'
          ? !!meta.firstFunder &&
            (t.faucetAddresses.length === 0 || t.faucetAddresses.includes(meta.firstFunder))
          : false;
    if (ok) await done(meta.firstFunder && q.kind === 'faucet_funded' ? [meta.firstFunder] : []);
    else await d.sql`select save_progress(${address}, ${q.id}, 0, 1)`;
  } else if (q.verification === 'onchain') {
    if (!INDEXER_TYPES.has(q.kind)) throw conflict('This quest is misconfigured.', 'INACTIVE');
    const meta = await d.indexer.meta(address);
    await refreshX(d, profile, meta);
    if (await clusterHold(d, profile, meta, t)) {
      throw forbidden(
        'Your address is held for a manual review. On-chain quests count once it is cleared.',
        'REVIEW',
      );
    }
    const params = checkParams(q, season, progress, t);
    let check = await d.indexer.check(address, q.kind, params);
    if (q.kind === 'nft_mint') check = await withoutBadgeMints(d, address, check, params);
    await d.sql`select save_progress(${address}, ${q.id}, ${check.progress}, ${check.target})`;
    if (check.done) await done(check.evidence.slice(0, 10));
  } else {
    throw badRequest('This quest is not verified here.');
  }

  profile = (await profileOf(d.sql, address)) ?? profile;
  return {
    outcome,
    credited,
    quest: await viewOf(d, q, profile),
    me: await meOf(d, profile, season),
  };
}

// ------------------------------------------------------------------ daily

export async function checkIn(d: Deps, caller: Caller): Promise<DailyResult> {
  const address = requireAddress(caller);
  const t = await loadTuning(d.sql);
  await takeRate(d, caller, t);
  const profile = await requireProfile(d, address);
  const season = await requireLiveSeason(d);
  const [r] = await d.sql<Array<{ o_result: string; o_streak: number; o_credited: number }>>`
    select o_result, o_streak, o_credited from daily_checkin(${address})`;
  if (!r || (r.o_result !== 'credited' && r.o_result !== 'already')) {
    if (r?.o_result === 'no_profile') throw conflict('Join the campaign first.', 'NO_PROFILE');
    throw conflict('Check-ins are not running.', 'INACTIVE');
  }
  return {
    outcome: r.o_result,
    credited: r.o_credited,
    streak: r.o_streak,
    me: await meOf(d, profile, season),
  };
}

// ------------------------------------------------------------------ leaderboard, referrals

export async function getLeaderboard(
  d: Deps,
  caller: Caller,
  limitRaw: string | null,
): Promise<Leaderboard> {
  const limit = Math.min(Math.max(Number.parseInt(limitRaw ?? '100', 10) || 100, 1), 500);
  const season = await activeSeason(d.sql);
  if (!season) return { season: null, rows: [], me: null };
  const rows = await d.sql<
    Array<{ o_rank: string; o_address: string; o_handle: string | null; o_points: string }>
  >`
    select o_rank, o_address, o_handle, o_points from leaderboard(${season.id}, ${limit})`;
  let me: Leaderboard['me'] = null;
  if (caller.address) {
    const [r] = await d.sql<Array<{ o_rank: string | null; o_points: string }>>`
      select o_rank, o_points from my_rank(${caller.address}, ${season.id})`;
    me = { rank: r?.o_rank ? num(r.o_rank) : null, points: num(r?.o_points) };
  }
  return {
    season: seasonView(season, d.now()),
    rows: rows.map((r) => ({
      rank: num(r.o_rank),
      address: r.o_address,
      xHandle: r.o_handle,
      points: num(r.o_points),
    })),
    me,
  };
}

export async function getReferrals(d: Deps, caller: Caller): Promise<Referrals> {
  const address = requireAddress(caller);
  const profile = await requireProfile(d, address);
  const t = await loadTuning(d.sql);
  const season = await activeSeason(d.sql);
  const [invite] = season
    ? await d.sql<Array<{ reward: number }>>`
        select reward from quests
         where season_id = ${season.id} and verification = 'invite' and active order by sort limit 1`
    : [];
  const rows = await d.sql<
    Array<{
      referred: string;
      x_handle: string | null;
      status: 'pending' | 'qualified';
      created_at: Date;
      qualified_at: Date | null;
      onchain: string;
    }>
  >`
    select r.referred, p.x_handle, r.status, r.created_at, r.qualified_at,
           (select count(*) from quest_progress qp join quests q on q.id = qp.quest_id
             where qp.address = r.referred and qp.count > 0 and q.verification = 'onchain') as onchain
      from referrals r join profiles p on p.address = r.referred
     where r.referrer = ${address}
     order by r.created_at desc
     limit 200`;
  return {
    code: profile.ref_code,
    link: refLink(d.env.env, profile.ref_code),
    required: t.refRequiredOnchain,
    reward: invite?.reward ?? t.refReward,
    minXAgeDays: t.refMinXAgeDays,
    minFollowers: t.refMinFollowers,
    invitees: rows.map((r) => ({
      address: r.referred,
      xHandle: r.x_handle,
      status: r.status,
      onchainDone: num(r.onchain),
      joinedAt: r.created_at.getTime(),
      qualifiedAt: r.qualified_at?.getTime() ?? null,
    })),
  };
}
