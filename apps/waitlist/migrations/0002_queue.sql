-- The waitlist becomes a plain line by sign-up order (02 §3.3, 2026-12-20): tasks, points, the
-- ledger, post links and referrals are dropped; entrants keep their row id (= their place in the
-- sign-up order), X data, email and status, and gain the X picture URL for the share card.
-- Apply with `pnpm --filter @degen/waitlist db:migrate` (local) or `db:migrate:remote` (SETUP.md §3).

DROP TRIGGER IF EXISTS ledger_credit;
DROP TRIGGER IF EXISTS entrants_hist_insert;
DROP TRIGGER IF EXISTS entrants_hist_delete;
DROP TRIGGER IF EXISTS entrants_hist_update;
DROP TABLE IF EXISTS referrals;
DROP TABLE IF EXISTS used_posts;
DROP TABLE IF EXISTS ledger;
DROP TABLE IF EXISTS task_progress;
DROP TABLE IF EXISTS points_hist;
DROP INDEX IF EXISTS entrants_line;

-- SQLite cannot drop UNIQUE or foreign-key columns in place, so the table is rebuilt with the same
-- ids (AUTOINCREMENT continues after the highest one).
CREATE TABLE entrants_v2 (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  x_user_id    TEXT    NOT NULL UNIQUE,
  x_handle     TEXT    NOT NULL,
  x_name       TEXT    NOT NULL DEFAULT '',
  x_avatar     TEXT,                            -- https://pbs.twimg.com/profile_images/…, NULL for none
  x_created_at INTEGER,                         -- unix ms, NULL when X did not say
  x_followers  INTEGER,
  email        TEXT,
  status       TEXT    NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'review', 'banned')),
  joined_at    INTEGER NOT NULL,
  seen_at      INTEGER NOT NULL
);

INSERT INTO entrants_v2 (id, x_user_id, x_handle, x_name, x_created_at, x_followers, email, status, joined_at, seen_at)
  SELECT id, x_user_id, x_handle, x_name, x_created_at, x_followers, email, status, joined_at, seen_at FROM entrants;

DROP TABLE entrants;
ALTER TABLE entrants_v2 RENAME TO entrants;

-- The line: spot = entrants in line with an id up to yours.
CREATE INDEX entrants_line ON entrants (status, id);
