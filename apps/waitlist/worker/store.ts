/**
 * D1 access and the waitlist rules (02 §3.3): entrants, the line (spot by sign-up order) and rate
 * limits. There are no tasks or points: signing in with X is the whole entry.
 */
import { cleanText } from '@degen/sdk/core';
import type { WaitlistMe } from '@degen/types';
import type { D1Database } from './env.ts';
import { rateLimited } from './http.ts';
import type { XUser } from './x.ts';

export interface EntrantRow {
  id: number;
  x_user_id: string;
  x_handle: string;
  x_name: string;
  x_avatar: string | null;
  x_created_at: number | null;
  x_followers: number | null;
  email: string | null;
  status: 'ok' | 'review' | 'banned';
  joined_at: number;
  seen_at: number;
  /** Moves on at sign-out; a session token is valid only for the epoch it was issued in (0003). */
  session_epoch: number;
}

export const WAITLIST_PATH = '/waitlist/';

export async function getEntrant(db: D1Database, id: number): Promise<EntrantRow | null> {
  return db.prepare('SELECT * FROM entrants WHERE id = ?').bind(id).first<EntrantRow>();
}

export async function entrantByX(db: D1Database, xUserId: string): Promise<EntrantRow | null> {
  return db.prepare('SELECT * FROM entrants WHERE x_user_id = ?').bind(xUserId).first<EntrantRow>();
}

/**
 * First sign-in creates the entrant, which takes the next spot; later ones refresh the X data
 * (handle, name, picture, account age, followers) and keep the spot.
 */
export async function signIn(
  db: D1Database,
  x: XUser,
  now: number,
): Promise<{ entrant: EntrantRow; created: boolean }> {
  const row = await db
    .prepare(
      `INSERT INTO entrants (x_user_id, x_handle, x_name, x_avatar, x_created_at, x_followers, joined_at, seen_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
       ON CONFLICT (x_user_id) DO UPDATE SET
         x_handle = excluded.x_handle, x_name = excluded.x_name, x_avatar = excluded.x_avatar,
         x_created_at = excluded.x_created_at, x_followers = excluded.x_followers, seen_at = excluded.seen_at
       RETURNING *`,
    )
    .bind(x.id, x.handle, cleanText(x.name, 50), x.avatar, x.createdAt, x.followers, now)
    .first<EntrantRow>();
  if (!row) throw new Error('could not store the entrant');
  return { entrant: row, created: row.joined_at === now && row.seen_at === now };
}

/** People in line (status `ok`). */
export async function lineTotal(db: D1Database): Promise<number> {
  const r = await db
    .prepare("SELECT COUNT(*) AS n FROM entrants WHERE status = 'ok'")
    .first<{ n: number }>();
  return r?.n ?? 0;
}

/** Place in line from 1: entrants in line who signed up first, plus one. Null while held. */
export async function spotOf(db: D1Database, e: EntrantRow): Promise<number | null> {
  if (e.status !== 'ok') return null;
  const r = await db
    .prepare("SELECT COUNT(*) AS n FROM entrants WHERE status = 'ok' AND id <= ?")
    .bind(e.id)
    .first<{ n: number }>();
  return r?.n ?? null;
}

export async function meView(db: D1Database, e: EntrantRow): Promise<WaitlistMe> {
  return {
    xHandle: e.x_handle,
    xName: e.x_name,
    avatar: e.x_avatar !== null,
    email: e.email,
    spot: await spotOf(db, e),
    status: e.status === 'ok' ? 'ok' : 'review',
    joinedAt: e.joined_at,
  };
}

const EMAIL_RE =
  /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** A plausible mailbox, trimmed and with a lowercase domain; null when it is not one. */
export function normalizeEmail(raw: string): string | null {
  const s = raw.trim();
  if (s.length > 254 || !EMAIL_RE.test(s)) return null;
  const at = s.lastIndexOf('@');
  const domain = s.slice(at + 1).toLowerCase();
  if (!/\.[a-z]{2,63}$/.test(domain)) return null;
  return `${s.slice(0, at)}@${domain}`;
}

export async function setEmail(db: D1Database, id: number, email: string | null): Promise<void> {
  await db.prepare('UPDATE entrants SET email = ? WHERE id = ?').bind(email, id).run();
}

/** Ends every session of the entrant: tokens issued before this carry an older epoch. */
export async function endSessions(db: D1Database, id: number): Promise<void> {
  await db
    .prepare('UPDATE entrants SET session_epoch = session_epoch + 1 WHERE id = ?')
    .bind(id)
    .run();
}

/** Deletes the entrant: the row is all there is. */
export async function deleteEntrant(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM entrants WHERE id = ?').bind(id).run();
}

/** Fixed-window counter; throws RATE_LIMITED with `retryAt` past the limit. */
export async function hit(
  db: D1Database,
  key: string,
  max: number,
  windowMs: number,
  now: number,
): Promise<void> {
  const slot = Math.floor(now / windowMs);
  const resetAt = (slot + 1) * windowMs;
  const r = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?1, 1, ?2)
       ON CONFLICT (bucket) DO UPDATE SET count = count + 1 RETURNING count`,
    )
    .bind(`${key}:${windowMs}:${slot}`, resetAt)
    .first<{ count: number }>();
  if ((r?.count ?? 0) > max) throw rateLimited(resetAt);
}

/** Daily cron: drops finished rate-limit windows. */
export async function prune(db: D1Database, now: number): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE reset_at < ?').bind(now).run();
}
