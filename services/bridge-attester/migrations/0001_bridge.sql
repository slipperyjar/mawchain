-- Bridge attester state (P14). Every row carries the attester's Degen operator address, so several attesters may share
-- one database (the E2E stand does); in production each operator runs its own Postgres.

-- Scan positions: `<chain>:deposits` (EVM: last scanned block; Solana: last processed deposit nonce) and
-- `<chain>:relay` (first outbound id the relayer has not finished).
create table bridge.cursors (
  attester text not null,
  name text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (attester, name)
);

-- Deposits x/bridge refused for a reason other than a pause (unknown asset, limits, recipient). Retried by the
-- reconcile loop, so a params change on the chain picks them up; deleted once the chain accepts or has them.
create table bridge.inbound_rejections (
  attester text not null,
  chain text not null,
  origin_tx_id text not null,
  event_index integer not null,
  origin_asset text not null,
  amount numeric(78, 0) not null,
  recipient text not null,
  deposit_nonce numeric(20, 0) not null,
  reason text not null,
  attempts integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  primary key (attester, chain, origin_tx_id, event_index)
);

-- Relayer attempts per withdrawal (backoff survives restarts).
create table bridge.relays (
  attester text not null,
  outbound_id numeric(20, 0) not null,
  chain text not null,
  attempts integer not null default 0,
  last_error text,
  next_at timestamptz not null default now(),
  tx text,
  done_at timestamptz,
  primary key (attester, outbound_id)
);

-- Reconciliation history: exact amounts as numeric, never floats.
create table bridge.reconciliations (
  id bigserial primary key,
  attester text not null,
  at timestamptz not null default now(),
  chain text not null,
  origin_asset text not null,
  ta text not null,
  supply numeric(78, 0) not null,
  locked numeric(78, 0) not null,
  ok boolean not null,
  paused boolean not null
);
create index reconciliations_at on bridge.reconciliations (attester, at desc);
