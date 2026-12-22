-- Sessions are bound to the entrant's X account and to a session epoch (02 §3.3, 2026-12-20): signing
-- out moves the epoch on, which ends every session of that entrant, on every device.
-- Apply with `pnpm --filter @degen/waitlist db:migrate:remote` before deploying (SETUP.md §1).

ALTER TABLE entrants ADD COLUMN session_epoch INTEGER NOT NULL DEFAULT 0;
