/**
 * DegenQuests: client of the quests functions (02 §3.2, P17) — campaign state, joining with a
 * referral code, GO (open) and Verify per quest, the daily check-in, leaderboard, referrals and
 * badge claims.
 *
 * The functions live on the quests app's origin under `/api` (`https://quests.{DOMAIN}/api`), so
 * the session cookie `degen_session` (02 §6) rides along with `credentials: 'include'`. The client
 * only names what it wants checked: the server decides what counts and how many points it gives.
 */
import { appUrl, getEnv, type DegenEnv } from '@degen/config';
import type {
  BadgeView,
  DailyResult,
  Leaderboard,
  QuestDenyReason,
  QuestsMe,
  QuestsState,
  QuestVerifyResult,
  QuestView,
  Referrals,
} from '@degen/types';
import { DegenError } from './errors.ts';
import {
  isNotJson,
  notJsonMessage,
  request,
  type FetchLike,
  type HttpOptions,
  type RequestOptions,
} from './http.ts';

export interface DegenQuestsOptions {
  /** Environment of the default base URL (`{quests app URL}/api`). Default: the current env. */
  env?: DegenEnv;
  /** Overrides the base URL, e.g. `${location.origin}/api` in the app itself. */
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retries?: number;
  /** Default 'include' (the session cookie). */
  credentials?: RequestCredentials;
}

const REASONS: ReadonlySet<string> = new Set<QuestDenyReason>([
  'NO_SESSION',
  'NO_PROFILE',
  'X_NOT_LINKED',
  'X_TAKEN',
  'NO_SEASON',
  'INACTIVE',
  'NOT_OPENED',
  'WAIT',
  'COOLDOWN',
  'BAD_LINK',
  'HANDLE_MISMATCH',
  'LINK_USED',
  'REVIEW',
  'NOT_ELIGIBLE',
  'RATE_LIMITED',
  'NOT_CONFIGURED',
]);

/**
 * A refused quests request (02 §3.2): `status` is the HTTP status, `code` the 02 §1.5 code,
 * `reason` why (null for generic errors), `retryAt` when to try again (timers, cooldowns, 429).
 */
export class QuestsError extends DegenError {
  readonly status: number;
  readonly reason: QuestDenyReason | null;
  readonly retryAt: number | null;
  constructor(
    status: number,
    code: string,
    message: string,
    reason: QuestDenyReason | null = null,
    retryAt: number | null = null,
  ) {
    super(code, message);
    this.status = status;
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

const enc = encodeURIComponent;

export class DegenQuests {
  readonly baseUrl: string;
  private readonly http: HttpOptions;

  constructor(opts: DegenQuestsOptions = {}) {
    const base =
      opts.baseUrl ?? `${appUrl('quests', opts.env ?? getEnv()).replace(/\/+$/, '')}/api`;
    this.baseUrl = base.replace(/\/+$/, '');
    this.http = {
      fetch: opts.fetch,
      timeoutMs: opts.timeoutMs ?? 20_000,
      retries: opts.retries ?? 2,
      credentials: opts.credentials ?? 'include',
    };
  }

  private async call<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await request(this.baseUrl, path, opts, this.http);
    if (res.status >= 200 && res.status < 300) {
      if (isNotJson(res)) throw new QuestsError(502, 'BAD_RESPONSE', notJsonMessage(path));
      return res.body as T;
    }
    const e = (
      res.body as {
        error?: {
          code?: string;
          message?: string;
          reason?: string | null;
          retryAt?: number | null;
        };
      } | null
    )?.error;
    const reason = e?.reason && REASONS.has(e.reason) ? (e.reason as QuestDenyReason) : null;
    throw new QuestsError(
      res.status,
      e?.code ?? (res.status >= 500 ? 'INTERNAL' : 'BAD_REQUEST'),
      e?.message ?? `quests request failed with HTTP ${res.status}`,
      reason,
      typeof e?.retryAt === 'number' ? e.retryAt : null,
    );
  }

  /** Season, quests with the caller's progress, and the caller's profile (when joined). */
  state(signal?: AbortSignal): Promise<QuestsState> {
    return this.call('/state', { signal });
  }

  /**
   * Joins the campaign with the current session and its linked X account. `ref` (from `?ref=`) is
   * bound only when the profile is created. Safe to repeat: it refreshes the X data.
   */
  join(ref?: string | null): Promise<QuestsMe> {
    return this.call('/profile', { method: 'POST', body: ref ? { ref } : {} });
  }

  /** GO: starts the server timer of a quest and returns its card. */
  open(questId: string): Promise<QuestView> {
    return this.call(`/quests/${enc(questId)}/open`, { method: 'POST', body: {} });
  }

  /** Verify: the server checks the quest (chain, X, timer or post link) and credits it once. */
  verify(questId: string, proof: { url?: string } = {}): Promise<QuestVerifyResult> {
    return this.call(`/quests/${enc(questId)}/verify`, { method: 'POST', body: proof });
  }

  checkIn(): Promise<DailyResult> {
    return this.call('/daily', { method: 'POST', body: {} });
  }

  leaderboard(limit = 100, signal?: AbortSignal): Promise<Leaderboard> {
    return this.call('/leaderboard', { query: { limit }, signal });
  }

  referrals(signal?: AbortSignal): Promise<Referrals> {
    return this.call('/referrals', { signal });
  }

  badges(signal?: AbortSignal): Promise<BadgeView[]> {
    return this.call('/badges', { signal });
  }

  /** Claims a badge: idempotent per (address, badge); the card comes back `minted` or `queued`. */
  claimBadge(badgeId: string): Promise<BadgeView> {
    return this.call(`/badges/${enc(badgeId)}/claim`, { method: 'POST', body: {} });
  }
}
