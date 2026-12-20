-- Waitlist of the pre-launch site (02 §3.3). Cloudflare D1 (SQLite); foreign keys are enforced by D1.
-- Apply with `pnpm --filter @degen/waitlist db:migrate` (local) or `db:migrate:remote` (SETUP.md §3).

-- One row per X account. X data is refreshed on every sign-in; X tokens are never stored.
CREATE TABLE entrants (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  x_user_id    TEXT    NOT NULL UNIQUE,
  x_handle     TEXT    NOT NULL,
  x_name       TEXT    NOT NULL DEFAULT '',
  x_created_at INTEGER,                         -- unix ms, NULL when X did not say
  x_followers  INTEGER,
  email        TEXT,
  ref_code     TEXT    NOT NULL UNIQUE,
  referrer_id  INTEGER REFERENCES entrants (id) ON DELETE SET NULL,
  points       INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  status       TEXT    NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'review', 'banned')),
  joined_at    INTEGER NOT NULL,
  seen_at      INTEGER NOT NULL
);
CREATE INDEX entrants_line ON entrants (status, points DESC, id);

-- Line histogram: how many entrants in line (status 'ok') hold each score. Kept by triggers, so the
-- spot of anyone is a sum over distinct scores plus a scan of their own score group only.
CREATE TABLE points_hist (
  points INTEGER PRIMARY KEY,
  n      INTEGER NOT NULL
);

CREATE TRIGGER entrants_hist_insert AFTER INSERT ON entrants WHEN NEW.status = 'ok'
BEGIN
  INSERT INTO points_hist (points, n) VALUES (NEW.points, 1)
    ON CONFLICT (points) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER entrants_hist_delete AFTER DELETE ON entrants WHEN OLD.status = 'ok'
BEGIN
  UPDATE points_hist SET n = n - 1 WHERE points = OLD.points;
  DELETE FROM points_hist WHERE points = OLD.points AND n <= 0;
END;

CREATE TRIGGER entrants_hist_update AFTER UPDATE OF points, status ON entrants
  WHEN OLD.points <> NEW.points OR OLD.status <> NEW.status
BEGIN
  UPDATE points_hist SET n = n - 1 WHERE points = OLD.points AND OLD.status = 'ok';
  DELETE FROM points_hist WHERE points = OLD.points AND n <= 0;
  INSERT INTO points_hist (points, n) SELECT NEW.points, 1 WHERE NEW.status = 'ok'
    ON CONFLICT (points) DO UPDATE SET n = n + 1;
END;

-- Task timers and completions. `evidence` is JSON (the post id and URL of a link task).
CREATE TABLE task_progress (
  entrant_id   INTEGER NOT NULL REFERENCES entrants (id) ON DELETE CASCADE,
  task_id      TEXT    NOT NULL,
  opened_at    INTEGER,
  completed_at INTEGER,
  evidence     TEXT,
  PRIMARY KEY (entrant_id, task_id)
);

-- Every credit is a ledger row with a unique idempotency key; the trigger keeps entrants.points.
CREATE TABLE ledger (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  entrant_id INTEGER NOT NULL REFERENCES entrants (id) ON DELETE CASCADE,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  reason     TEXT    NOT NULL,
  idem_key   TEXT    NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX ledger_entrant ON ledger (entrant_id, reason);

CREATE TRIGGER ledger_credit AFTER INSERT ON ledger
BEGIN
  UPDATE entrants SET points = points + NEW.amount WHERE id = NEW.entrant_id;
END;

-- One post proves one completion, for everyone.
CREATE TABLE used_posts (
  post_id    TEXT    PRIMARY KEY,
  entrant_id INTEGER NOT NULL REFERENCES entrants (id) ON DELETE CASCADE,
  task_id    TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);

-- Recruits: bound once, when the recruit's entrant is created.
CREATE TABLE referrals (
  referred_id  INTEGER PRIMARY KEY REFERENCES entrants (id) ON DELETE CASCADE,
  referrer_id  INTEGER NOT NULL REFERENCES entrants (id) ON DELETE CASCADE,
  status       TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'qualified')),
  created_at   INTEGER NOT NULL,
  qualified_at INTEGER,
  CHECK (referred_id <> referrer_id)
);
CREATE INDEX referrals_referrer ON referrals (referrer_id, status);

-- Fixed-window rate limits per IP hash or entrant; pruned by the daily cron.
CREATE TABLE rate_limits (
  bucket   TEXT    PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX rate_limits_reset ON rate_limits (reset_at);
