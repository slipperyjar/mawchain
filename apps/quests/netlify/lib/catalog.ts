/**
 * Quest rows → `QuestView` (02 §3.2): the state machine of a card, the action link and the text
 * placeholders. Pure functions (tested without a database).
 *
 * `quests.action_url` forms:
 * - `app:<app>[/<path>]` → the app's canonical URL (02 §8) with `?ref=quests`;
 * - `quests:<path>` → a page of this app (`/referrals`);
 * - `x:follow` → X follow intent for the handle in `chain.json → brand.x`;
 * - `x:repost:<post id>` → X repost intent;
 * - `x:quote` → X post intent with the caller's referral link;
 * - `brand:telegram` → `chain.json → brand.telegram`;
 * - an `https://` URL, or '' for no action.
 * A link whose brand value is still a placeholder (`<handle>`) makes the quest unavailable: it is
 * neither listed nor claimable, so nobody is sent to a dead link.
 */
import { APP_URLS, BRAND, CHAIN, DENOM, type AppName, type DegenEnv } from '@degen/config';
import type { QuestState, QuestVerification, QuestView } from '@degen/types';

export interface QuestRow {
  id: string;
  season_id: string;
  grp: string;
  kind: string;
  title: string;
  description: string;
  action_url: string;
  params: Record<string, unknown>;
  reward: number;
  verification: QuestVerification;
  repeatable: boolean;
  cooldown_h: number;
  min_wait_sec: number;
  active: boolean;
  sort: number;
  app: string;
}

export interface ProgressRow {
  quest_id: string;
  opened_at: Date | null;
  completed_at: Date | null;
  count: number;
  progress: number | null;
  target: number | null;
}

/** `{display}` / `{codename}` in titles and descriptions. */
export function fill(text: string): string {
  return text.replaceAll('{display}', DENOM.display).replaceAll('{codename}', CHAIN.codename);
}

const isPlaceholder = (s: string) => /[<>]/.test(s) || s.trim() === '';

function httpsUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !isPlaceholder(raw) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The X handle of `brand.x` (`https://x.com/<handle>`), or null while it is a placeholder. */
export function brandXHandle(): string | null {
  const url = httpsUrl(BRAND.x);
  if (!url) return null;
  const handle = new URL(url).pathname.split('/').filter(Boolean)[0] ?? '';
  return /^[A-Za-z0-9_]{1,15}$/.test(handle) ? handle : null;
}

export function refLink(env: DegenEnv, code: string): string {
  return `${APP_URLS[env].quests.replace(/\/+$/, '')}/?ref=${encodeURIComponent(code)}`;
}

export interface ActionLink {
  /** false: the link cannot be built (a placeholder or a bad value): hide the quest */
  available: boolean;
  url: string | null;
}

const NONE: ActionLink = { available: true, url: null };
const UNAVAILABLE: ActionLink = { available: false, url: null };

export function resolveAction(action: string, env: DegenEnv, refCode: string | null): ActionLink {
  const a = action.trim();
  if (!a) return NONE;
  if (a.startsWith('app:')) {
    const rest = a.slice(4);
    const slash = rest.indexOf('/');
    const app = (slash < 0 ? rest : rest.slice(0, slash)) as AppName;
    const path = slash < 0 ? '' : rest.slice(slash + 1);
    const base = (APP_URLS[env] as Record<string, string>)[app];
    if (!base || !/^[A-Za-z0-9/_.-]*$/.test(path)) return UNAVAILABLE;
    const url = new URL(`${base.replace(/\/+$/, '')}/${path}`);
    url.searchParams.set('ref', 'quests');
    return { available: true, url: url.toString() };
  }
  if (a.startsWith('quests:')) {
    const path = a.slice(7);
    return /^[a-z-]{1,32}$/.test(path) ? { available: true, url: `/${path}` } : UNAVAILABLE;
  }
  if (a === 'x:follow') {
    const handle = brandXHandle();
    return handle
      ? { available: true, url: `https://x.com/intent/follow?screen_name=${handle}` }
      : UNAVAILABLE;
  }
  if (a.startsWith('x:repost:')) {
    const id = a.slice(9);
    return /^[0-9]{1,25}$/.test(id)
      ? { available: true, url: `https://x.com/intent/retweet?tweet_id=${id}` }
      : UNAVAILABLE;
  }
  if (a === 'x:quote') {
    if (!refCode) return NONE;
    const text = `Running ops on the ${BRAND.name} testnet. Points track participation, not value.`;
    const url = new URL('https://x.com/intent/tweet');
    url.searchParams.set('text', text);
    url.searchParams.set('url', refLink(env, refCode));
    return { available: true, url: url.toString() };
  }
  if (a === 'brand:telegram') {
    const url = httpsUrl(BRAND.telegram);
    return url ? { available: true, url } : UNAVAILABLE;
  }
  const url = httpsUrl(a);
  return url ? { available: true, url } : UNAVAILABLE;
}

/** A quest is listed and claimable only when active and its action link can be built. */
export function isAvailable(q: QuestRow, env: DegenEnv): boolean {
  // the quote link needs a ref code; availability does not depend on the caller
  return q.active && resolveAction(q.action_url, env, 'x').available;
}

const UTC_DAY = 86_400_000;
export const nextUtcMidnight = (now: number) => Math.floor(now / UTC_DAY) * UTC_DAY + UTC_DAY;

export interface ViewContext {
  env: DegenEnv;
  now: number;
  refCode: string | null;
  /** anti-sybil hold of the caller */
  held: boolean;
  /** the caller checked in today (daily quest) */
  checkedInToday: boolean;
}

export function stateOf(
  q: QuestRow,
  p: ProgressRow | undefined,
  c: ViewContext,
): { state: QuestState; readyAt: number | null } {
  const count = p?.count ?? 0;
  if (q.verification === 'daily')
    return c.checkedInToday
      ? { state: 'done', readyAt: nextUtcMidnight(c.now) }
      : { state: 'todo', readyAt: null };
  if (q.verification === 'invite') return { state: count > 0 ? 'progress' : 'todo', readyAt: null };
  if (count > 0 && !q.repeatable) return { state: 'done', readyAt: null };
  if (q.repeatable && count > 0 && q.cooldown_h > 0 && p?.completed_at) {
    const ready = p.completed_at.getTime() + q.cooldown_h * 3_600_000;
    if (c.now < ready) return { state: 'cooldown', readyAt: ready };
  }
  if (c.held && q.verification === 'onchain') return { state: 'review', readyAt: null };
  if (q.verification === 'timer' && p?.opened_at)
    return { state: 'open', readyAt: p.opened_at.getTime() + q.min_wait_sec * 1000 };
  // "in progress (x/y)" once something counts; 0/y stays a plain todo
  if (
    q.verification === 'onchain' &&
    p &&
    p.target !== null &&
    p.progress !== null &&
    p.target > 0 &&
    p.progress > 0
  )
    return { state: 'progress', readyAt: null };
  return { state: 'todo', readyAt: null };
}

export function toView(q: QuestRow, p: ProgressRow | undefined, c: ViewContext): QuestView {
  const { state, readyAt } = stateOf(q, p, c);
  const tracked = q.verification === 'onchain' && !!p && p.target !== null && state !== 'done';
  return {
    id: q.id,
    group: q.grp,
    kind: q.kind,
    title: fill(q.title),
    description: fill(q.description),
    app: q.app,
    action: resolveAction(q.action_url, c.env, c.refCode).url,
    reward: q.reward,
    verification: q.verification,
    repeatable: q.repeatable,
    minWaitSec: q.min_wait_sec,
    state,
    count: p?.count ?? 0,
    readyAt,
    progress: tracked ? (p?.progress ?? null) : null,
    target: tracked ? (p?.target ?? null) : null,
  };
}
