-- Faucet (P09, 02 §3.1): its own schema in the database shared with the indexer and the API.
-- Applied by the faucet service on start (services/faucet/src/db.ts), tracked in
-- faucet.schema_migrations. Every statement is idempotent.

create schema if not exists faucet;

-- One row per claim. `sending` is internal (picked for a batch, not confirmed broadcast yet) and is
-- reported as `queued`; `solo` claims go out one per tx after their batch was rejected.
create table if not exists faucet.claims (
  id uuid primary key default gen_random_uuid(),
  address text not null,
  x_user_id text,
  ip text not null,
  amount numeric(78,0) not null check (amount > 0),
  bonus boolean not null default false,
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'confirmed', 'failed')),
  attempts integer not null default 0,
  solo boolean not null default false,
  tx_hash text,
  height bigint,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists claims_open on faucet.claims (status, created_at)
  where status in ('queued', 'sending', 'sent');
create index if not exists claims_address on faucet.claims (address, created_at desc);
create index if not exists claims_tx on faucet.claims (tx_hash) where tx_hash is not null;

-- Rate limits. The primary key is what closes races: parallel claims of one X account (or one
-- address) serialize on the same row, and the conditional upsert lets exactly one through per
-- window. kind: x (key = X user id), address, ip, global (key = 'all').
--   window_start + window > now(): the window is open; `count` claims were taken in it.
--   claim_id: the claim that took the slot last (a claim that finally fails gives x/address back).
create table if not exists faucet.limits (
  kind text not null check (kind in ('x', 'address', 'ip', 'global')),
  key text not null,
  window_start timestamptz not null,
  count integer not null check (count > 0),
  claim_id uuid,
  primary key (kind, key)
);
create index if not exists limits_claim on faucet.limits (claim_id);
