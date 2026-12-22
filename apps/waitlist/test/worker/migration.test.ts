/**
 * 0002_queue.sql and 0003_session_epoch.sql on a database that already ran the task-and-points
 * schema (0001): people in line keep their row id (their sign-up order), X data, email and status;
 * the points tables are gone and every entrant starts at session epoch 0.
 */
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../../tools/d1.ts';
import type { D1Database } from '../../worker/env.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
let proxy: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
let db: D1Database;

beforeAll(async () => {
  proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(root, 'wrangler.jsonc'),
    persist: false,
  });
  db = proxy.env.DB;
}, 60_000);

afterAll(async () => {
  await proxy?.dispose();
});

describe('0002_queue.sql and 0003_session_epoch.sql', () => {
  it('keeps entrants and their order, drops tasks, points and referrals', async () => {
    const only1 = mkdtempSync(join(tmpdir(), 'wl-mig-'));
    copyFileSync(join(MIGRATIONS_DIR, '0001_waitlist.sql'), join(only1, '0001_waitlist.sql'));
    expect(await migrate(db, only1)).toEqual(['0001_waitlist.sql']);

    await db.batch([
      db.prepare(
        `INSERT INTO entrants (id, x_user_id, x_handle, x_name, ref_code, points, status, email, joined_at, seen_at)
         VALUES (3, '11', 'first', 'First', 'AAAAAAAA', 0, 'ok', 'a@example.com', 100, 100),
                (7, '12', 'second', 'Second', 'BBBBBBBB', 0, 'review', NULL, 200, 200),
                (9, '13', 'third', 'Third', 'CCCCCCCC', 0, 'ok', NULL, 300, 300)`,
      ),
      db.prepare(
        "INSERT INTO ledger (entrant_id, amount, reason, idem_key, created_at) VALUES (9, 500, 'task:x_link', 'k1', 1)",
      ),
      db.prepare('INSERT INTO referrals (referred_id, referrer_id, created_at) VALUES (9, 3, 1)'),
    ]);

    expect(await migrate(db)).toEqual(['0002_queue.sql', '0003_session_epoch.sql']);

    const rows = await db
      .prepare(
        'SELECT id, x_handle, email, status, x_avatar, session_epoch FROM entrants ORDER BY id',
      )
      .all<Record<string, unknown>>();
    expect(rows.results).toEqual([
      {
        id: 3,
        x_handle: 'first',
        email: 'a@example.com',
        status: 'ok',
        x_avatar: null,
        session_epoch: 0,
      },
      {
        id: 7,
        x_handle: 'second',
        email: null,
        status: 'review',
        x_avatar: null,
        session_epoch: 0,
      },
      { id: 9, x_handle: 'third', email: null, status: 'ok', x_avatar: null, session_epoch: 0 },
    ]);
    const tables = await db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger') ORDER BY name")
      .all<{ name: string }>();
    const names = tables.results.map((t) => t.name);
    for (const gone of ['ledger', 'points_hist', 'referrals', 'task_progress', 'used_posts']) {
      expect(names).not.toContain(gone);
    }
    expect(names.some((n) => n.startsWith('entrants_hist') || n === 'ledger_credit')).toBe(false);

    // new sign-ups continue after the highest id, so the order holds
    const next = await db
      .prepare(
        "INSERT INTO entrants (x_user_id, x_handle, joined_at, seen_at) VALUES ('14', 'fourth', 400, 400) RETURNING id",
      )
      .first<{ id: number }>();
    expect(next?.id).toBe(10);
  });
});
