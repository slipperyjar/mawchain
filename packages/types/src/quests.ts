// Verbatim copy of the TS block of docs/knowledge/02-interfaces.md §3.2 (Quests API, P17). Do not edit
// here: change 02 first, add a §13 changelog entry, bump the minor version of @degen/types and list the
// affected blocks. test/verbatim.test.ts fails if this file and 02 drift apart.

import type { Address, UnixMs } from './api';

export type QuestVerification = 'onchain' | 'meta' | 'timer' | 'link' | 'invite' | 'daily';

/**
 * todo: nothing started · open: timer running or claimable (`readyAt`) · progress: last check x/y ·
 * review: held for manual anti-sybil review · cooldown: repeatable, next run at `readyAt` · done.
 */
export type QuestState = 'todo' | 'open' | 'progress' | 'review' | 'cooldown' | 'done';

export interface QuestSeason {
  id: string; name: string;
  startsAt: UnixMs; endsAt: UnixMs;
  active: boolean;                     // active and now within [startsAt, endsAt)
}

export interface QuestView {
  id: string;
  group: string;                       // display group: Onboarding, Pump, Swap…
  kind: string;                        // indexer quest type (02 §12.1), x_linked, faucet_funded, social, invite, daily
  title: string; description: string;
  app: string;                         // AppId-like tag of the app the action opens, '' for none
  action: string | null;               // https URL (canonical app link with ?ref=quests, X intent) or an in-app path
  reward: number;                      // points (daily: the base before the streak multiplier)
  verification: QuestVerification;
  repeatable: boolean;
  minWaitSec: number;                  // timer quests: wait between open and claim
  state: QuestState;
  count: number;                       // completions (invite: qualified invitees)
  readyAt: UnixMs | null;              // open: claim allowed from; cooldown: next run; daily done: next check-in
  progress: number | null; target: number | null;   // last on-chain check
}

export interface QuestsMe {
  address: Address;
  xHandle: string | null;
  refCode: string;
  refLink: string;                     // links.quests(refCode), 02 §8
  referrer: Address | null;
  points: number;                      // active season
  rank: number | null;                 // null while held, off the board or without points
  streak: number;                      // current daily streak (0 when the last check-in was before yesterday)
  checkedInToday: boolean;
  held: boolean;                       // anti-sybil: on-chain quests wait for a manual review
}

export interface QuestsState {
  season: QuestSeason | null;
  quests: QuestView[];                 // active quests of the season, sorted; empty without a season
  address: Address | null;             // session address, null when signed out
  me: QuestsMe | null;                 // null when signed out or before POST /profile
  now: UnixMs;                         // server clock, for timers
}

export type QuestOutcome = 'credited' | 'progress' | 'already';

export interface QuestVerifyResult {
  outcome: QuestOutcome;
  credited: number;                    // points added by this call (0 unless credited)
  quest: QuestView;
  me: QuestsMe;
}

export interface DailyResult {
  outcome: 'credited' | 'already';
  credited: number;
  streak: number;
  me: QuestsMe;
}

export interface LeaderRow { rank: number; address: Address; xHandle: string | null; points: number }

export interface Leaderboard {
  season: QuestSeason | null;
  rows: LeaderRow[];                   // top `limit` (≤ 500, default 100), ties go to whoever got there first
  me: { rank: number | null; points: number } | null;
}

export interface Invitee {
  address: Address; xHandle: string | null;
  status: 'pending' | 'qualified';
  onchainDone: number;                 // on-chain quests completed (qualifies at `required`)
  joinedAt: UnixMs; qualifiedAt: UnixMs | null;
}

export interface Referrals {
  code: string; link: string;
  required: number;                    // on-chain quests an invitee must complete
  reward: number;                      // points per qualified invitee
  minXAgeDays: number; minFollowers: number;
  invitees: Invitee[];                 // newest first, up to 200
}

export type BadgeClaimStatus = 'queued' | 'sending' | 'minted' | 'failed';

export interface BadgeCriterion { key: string; label: string; have: number; need: number; ok: boolean }

export interface BadgeView {
  id: string; title: string; description: string;
  image: string;                       // https URL of the badge art
  collection: Address | null;          // soulbound x/nftlaunch collection; null until created
  criteria: BadgeCriterion[];
  eligible: boolean;                   // false when signed out
  claim: { status: BadgeClaimStatus; txHash: string | null; error: string | null } | null;
}

/** Why a request is refused: `reason` of an error body. */
export type QuestDenyReason =
  | 'NO_SESSION' | 'NO_PROFILE' | 'X_NOT_LINKED' | 'X_TAKEN' | 'NO_SEASON' | 'INACTIVE'
  | 'NOT_OPENED' | 'WAIT' | 'COOLDOWN' | 'BAD_LINK' | 'HANDLE_MISMATCH' | 'LINK_USED'
  | 'REVIEW' | 'NOT_ELIGIBLE' | 'RATE_LIMITED' | 'NOT_CONFIGURED';

export interface QuestErrorBody {
  error: { code: string; reason: QuestDenyReason | null; message: string; retryAt: UnixMs | null };
}
