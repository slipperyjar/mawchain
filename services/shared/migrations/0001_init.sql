-- P06 · Indexer schema (Postgres 16). Idempotent: every statement can run again.
-- Amounts are integers in base units: numeric(78,0) holds any 256-bit value (01 §6: supply ≤ 2^128 − 1).
-- Prices and other derived quote values are exact numeric decimals, never float.

create extension if not exists pg_trgm;

-- ------------------------------------------------------------------ indexer state, tunables

create table if not exists indexer_state (
  id smallint primary key default 1 check (id = 1),
  chain_id text not null,
  height bigint not null default 0,          -- last fully processed block
  genesis_loaded boolean not null default false,
  updated_at timestamptz not null default now()
);

-- TUNE values read by the stats worker (trending weights, pulse thresholds, boost decay).
create table if not exists config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into config (key, value) values
  ('trending', '{"volume":0.35,"txns":0.25,"makers":0.25,"change":0.15,"ageFreeHours":6,"agePenaltyPerHour":0.05,"agePenaltyMax":1.5}'),
  ('pulse', '{"newMaxAgeMin":60,"newMaxProgressBps":6000,"stretchMinProgressBps":6000,"migratedMaxAgeHours":24,"limit":100}'),
  ('boost', '{"decayHours":24}'),
  ('risk', '{"sniperBlocks":2}')
on conflict (key) do nothing;

-- ------------------------------------------------------------------ blocks and transactions

create table if not exists blocks (
  height bigint primary key,
  hash text not null,
  time timestamptz not null,
  proposer text not null,                    -- consensus address, upper hex
  tx_count integer not null,
  gas_used bigint not null,
  gas_wanted bigint not null
);
create index if not exists blocks_time on blocks (time);

create table if not exists txs (
  hash text primary key,                     -- upper hex sha256 of the tx bytes
  height bigint not null,
  idx integer not null,
  time timestamptz not null,
  code integer not null,
  codespace text,
  signer text not null,
  fee numeric(78,0) not null,                -- native denom part of the fee
  gas_used bigint not null,
  gas_wanted bigint not null,
  memo text not null,
  app text,
  memo_extras jsonb not null default '{}',
  raw_log text not null default '',
  unique (height, idx)
);
create index if not exists txs_signer on txs (signer, height desc, idx desc);
create index if not exists txs_app on txs (app, height desc) where app is not null;

-- Every address a tx touched (signer, transfer parties, event addresses): the explorer's address view.
create table if not exists tx_addresses (
  address text not null,
  height bigint not null,
  idx integer not null,
  hash text not null,
  primary key (address, height, idx)
);

create table if not exists tx_msgs (
  tx_hash text not null,
  idx integer not null,
  type_url text not null,
  summary text not null,
  primary key (tx_hash, idx)
);
create index if not exists tx_msgs_type on tx_msgs (type_url);

-- Raw events, partitioned by height (100 000 blocks per partition), kept 30 days (retention job).
create table if not exists events_raw (
  height bigint not null,
  tx_index integer not null,                 -- -1: finalize_block_events
  event_index integer not null,
  type text not null,
  attrs jsonb not null,
  primary key (height, tx_index, event_index)
) partition by range (height);

-- ------------------------------------------------------------------ balances and addresses

create table if not exists balances (
  address text not null,
  denom text not null,
  amount numeric(78,0) not null,
  updated_height bigint not null,
  primary key (address, denom)
);
create index if not exists balances_holders on balances (denom, amount desc) where amount > 0;

create table if not exists address_meta (
  address text primary key,
  first_seen_height bigint,
  first_seen_at timestamptz,
  first_funder text,
  label text,
  is_module boolean not null default false,
  tx_count integer not null default 0
);
create index if not exists address_meta_funder on address_meta (first_funder);

-- ------------------------------------------------------------------ tokens, curves, pools

create table if not exists tokens (
  ta text primary key,
  denom text not null unique,
  symbol text not null,
  name text not null,
  decimals integer not null,
  description text,
  image text,
  image_sha256 text,
  socials jsonb not null default '{}',
  creator text,
  origin text not null,                      -- native | launchpad | standard | bridge | ibc
  origin_chain text,
  origin_address text,
  metadata_admin text,
  mint_admin text,
  total_supply numeric(78,0) not null,
  created_height bigint not null,
  created_at timestamptz not null,
  status text not null default 'none',       -- curve | graduated | amm | none
  last_price numeric,                        -- DEGEN per whole token, last trade
  ath_price numeric not null default 0,
  last_trade_at timestamptz,
  bundlers text[] not null default '{}'      -- creation-block buyers sharing a first funder
);
create index if not exists tokens_last_trade on tokens (last_trade_at desc) where last_trade_at is not null;
create index if not exists tokens_creator on tokens (creator, created_height desc);
create index if not exists tokens_created on tokens (created_height desc);
create index if not exists tokens_symbol on tokens (lower(symbol) text_pattern_ops);
create index if not exists tokens_name_trgm on tokens using gin (lower(name) gin_trgm_ops);

create table if not exists curves (
  ta text primary key,
  denom text not null,
  creator text not null,
  v_quote numeric(78,0) not null,
  v_token numeric(78,0) not null,
  r_quote numeric(78,0) not null,
  r_token numeric(78,0) not null,
  reserved_token numeric(78,0) not null,
  initial_real_token numeric(78,0) not null,
  progress_bps integer not null default 0,
  complete boolean not null default false,
  graduated_pool_id bigint,
  graduated_at timestamptz,
  graduated_height bigint,
  creator_fees_accrued numeric(78,0) not null default 0,
  created_height bigint not null
);
create index if not exists curves_graduated on curves (graduated_at desc) where complete;

create table if not exists pools (
  id bigint primary key,
  denom0 text not null,
  denom1 text not null,
  reserve0 numeric(78,0) not null,
  reserve1 numeric(78,0) not null,
  fee_bps integer not null,
  lp_denom text not null,
  total_shares numeric(78,0) not null,
  source text not null,                      -- user | graduation
  creator text not null,
  created_height bigint not null,
  created_at timestamptz not null
);
create index if not exists pools_denom0 on pools (denom0);
create index if not exists pools_denom1 on pools (denom1);

-- Pool state after the last change in a block.
create table if not exists pool_snapshots (
  pool_id bigint not null,
  height bigint not null,
  time timestamptz not null,
  reserve0 numeric(78,0) not null,
  reserve1 numeric(78,0) not null,
  total_shares numeric(78,0) not null,
  primary key (pool_id, height)
);

-- Every AMM hop (all pairs, also token/token): pool volume and fees.
create table if not exists pool_swaps (
  id text primary key,                       -- height:txIndex:eventIndex
  pool_id bigint not null,
  height bigint not null,
  ts timestamptz not null,
  tx_hash text not null,
  sender text not null,
  denom_in text not null,
  amount_in numeric(78,0) not null,
  denom_out text not null,
  amount_out numeric(78,0) not null,
  fee_amount numeric(78,0) not null,
  protocol_fee numeric(78,0) not null
);
create index if not exists pool_swaps_pool on pool_swaps (pool_id, ts desc);
create index if not exists pool_swaps_sender on pool_swaps (sender, ts desc);

create table if not exists liquidity_events (
  id text primary key,
  pool_id bigint not null,
  height bigint not null,
  ts timestamptz not null,
  tx_hash text not null,
  sender text not null,
  kind text not null,                        -- create | add | remove
  amount0 numeric(78,0) not null,
  amount1 numeric(78,0) not null,
  shares numeric(78,0) not null
);
create index if not exists liquidity_sender on liquidity_events (sender, ts desc);

-- ------------------------------------------------------------------ trades and candles

-- Monthly partitions on ts, created on demand by the indexer (ensure_trades_partition).
create table if not exists trades (
  id text not null,                          -- height:txIndex:eventIndex (02 §2 Trade.id)
  height bigint not null,
  tx_index integer not null,
  event_index integer not null,
  tx_hash text not null,
  ts timestamptz not null,
  ta text not null,
  venue text not null,                       -- curve | amm
  pool_id bigint,
  side text not null,                        -- buy | sell
  trader text not null,
  token_amount numeric(78,0) not null,
  quote_amount numeric(78,0) not null,       -- udegen, net for the trader
  price numeric not null,                    -- DEGEN per 1 whole token
  mcap numeric not null,                     -- DEGEN
  app text,
  tags text[] not null default '{}',
  primary key (ts, id)
) partition by range (ts);
create index if not exists trades_ta on trades (ta, height desc, tx_index desc, event_index desc);
create index if not exists trades_trader on trades (trader, height desc, tx_index desc, event_index desc);
create index if not exists trades_pool on trades (pool_id, ts) where pool_id is not null;

-- subject: a token address or 'pool:{id}'; tf ≥ 1m (1s and 15s live in Redis for 30 minutes).
create table if not exists candles (
  subject text not null,
  tf text not null,
  t timestamptz not null,
  o numeric not null,
  h numeric not null,
  l numeric not null,
  c numeric not null,
  v numeric not null,                        -- quote volume, DEGEN
  n integer not null,
  primary key (subject, tf, t)
);

-- Average cost in udegen (integers). realized_pnl_quote may be negative.
create table if not exists positions (
  address text not null,
  ta text not null,
  balance numeric(78,0) not null default 0,
  cost_basis_quote numeric(78,0) not null default 0,
  realized_pnl_quote numeric(78,0) not null default 0,
  bought_quote numeric(78,0) not null default 0,
  sold_quote numeric(78,0) not null default 0,
  buys integer not null default 0,
  sells integer not null default 0,
  transfer_in boolean not null default false,
  first_at timestamptz,
  last_at timestamptz,
  primary key (address, ta)
);
create index if not exists positions_ta on positions (ta);

-- ------------------------------------------------------------------ stats

-- One hot row per token, rebuilt by the stats worker; `data` is the TokenStats DTO.
create table if not exists token_stats (
  ta text primary key,
  data jsonb not null,
  price numeric not null default 0,
  mcap numeric not null default 0,
  liquidity numeric not null default 0,
  volume_h24 numeric not null default 0,
  change_h1 numeric not null default 0,
  change_h24 numeric not null default 0,
  holders integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists token_stats_mcap on token_stats (mcap desc);
create index if not exists token_stats_volume on token_stats (volume_h24 desc);

-- Pool stats (TVL, 24h volume, fees, APR), rebuilt by the stats worker; `data` is Pool['stats'].
create table if not exists pool_stats (
  pool_id bigint primary key,
  data jsonb not null,
  tvl numeric not null default 0,
  volume_h24 numeric not null default 0,
  updated_at timestamptz not null default now()
);

-- NFT collection stats, rebuilt by the stats worker; `data` is NftCollection['stats'].
create table if not exists nft_collection_stats (
  address text primary key,
  data jsonb not null,
  floor numeric(78,0),
  volume_h24 numeric(78,0) not null default 0,
  trending double precision not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists trending_scores (
  ta text not null,
  win text not null,                         -- m5 | h1 | h6 | h24
  score double precision not null,           -- ranking score only, not money
  primary key (ta, win)
);
create index if not exists trending_by_window on trending_scores (win, score desc);

create table if not exists token_boosts (
  id text primary key,                       -- height:txIndex:msgIndex
  ta text not null,
  payer text not null,
  amount numeric(78,0) not null,
  height bigint not null,
  ts timestamptz not null,
  tx_hash text not null
);
create index if not exists token_boosts_ta on token_boosts (ta, ts desc);

-- ------------------------------------------------------------------ NFT

create table if not exists nft_collections (
  address text primary key,
  creator text not null,
  symbol text not null,
  name text not null,
  description text not null,
  image text,
  base_uri text not null default '',
  placeholder_uri text not null default '',
  max_supply integer not null,
  minted integer not null default 0,
  royalty_bps integer not null,
  royalty_recipient text not null,
  transferable boolean not null,
  admin_mint boolean not null,
  revealed boolean not null default false,
  metadata_frozen boolean not null default false,
  phases jsonb not null default '[]',
  phase_minted jsonb not null default '[]',
  proceeds numeric(78,0) not null default 0,
  created_height bigint not null,
  created_at timestamptz not null
);
create index if not exists nft_collections_name_trgm on nft_collections using gin (lower(name) gin_trgm_ops);

create table if not exists nft_items (
  collection text not null,
  nft_id text not null,
  num bigint not null,                       -- numeric id for sorting
  owner text not null,                       -- real owner (seller while escrowed)
  escrow boolean not null default false,
  name text,
  image text,
  attributes jsonb not null default '[]',
  metadata_uri text,
  metadata_status text not null default 'pending', -- pending | ok | error
  metadata_error text,
  metadata_attempts integer not null default 0,
  metadata_next_at timestamptz not null default now(),
  rarity_score double precision,
  rarity_rank integer,
  last_sale numeric(78,0),
  minted_height bigint not null,
  minted_at timestamptz not null,
  primary key (collection, nft_id)
);
create index if not exists nft_items_owner on nft_items (owner, collection);
create index if not exists nft_items_meta on nft_items (metadata_next_at) where metadata_status <> 'ok';

create table if not exists nft_traits (
  collection text not null,
  trait_type text not null,
  value text not null,
  count integer not null,
  primary key (collection, trait_type, value)
);

create table if not exists nft_listings (
  id bigint primary key,
  collection text not null,
  nft_id text not null,
  seller text not null,
  price numeric(78,0) not null,
  expires_at timestamptz,
  created_height bigint not null,
  created_at timestamptz not null,
  active boolean not null default true,
  closed_reason text,
  closed_height bigint
);
create index if not exists nft_listings_active on nft_listings (collection, price) where active;
create index if not exists nft_listings_item on nft_listings (collection, nft_id) where active;

create table if not exists nft_offers (
  id bigint primary key,
  kind text not null,                        -- item | collection
  collection text not null,
  nft_id text,
  bidder text not null,
  price_per_item numeric(78,0) not null,
  quantity integer not null,
  remaining integer not null,
  expires_at timestamptz,
  created_height bigint not null,
  created_at timestamptz not null,
  active boolean not null default true
);
create index if not exists nft_offers_active on nft_offers (collection, price_per_item desc) where active;

create table if not exists nft_sales (
  id text primary key,
  collection text not null,
  nft_id text not null,
  seller text not null,
  buyer text not null,
  price numeric(78,0) not null,
  royalty numeric(78,0) not null,
  fee numeric(78,0) not null,
  kind text not null,
  height bigint not null,
  ts timestamptz not null,
  tx_hash text not null
);
create index if not exists nft_sales_collection on nft_sales (collection, ts desc);
create index if not exists nft_sales_buyer on nft_sales (buyer, ts desc);
create index if not exists nft_sales_seller on nft_sales (seller, ts desc);

create table if not exists nft_activity (
  id text primary key,
  height bigint not null,
  tx_index integer not null,
  event_index integer not null,
  ts timestamptz not null,
  tx_hash text not null,
  kind text not null,                        -- mint | list | cancel | sale | offer | transfer
  collection text not null,
  nft_id text,
  from_addr text,
  to_addr text,
  price numeric(78,0)
);
create index if not exists nft_activity_collection on nft_activity (collection, height desc, tx_index desc, event_index desc);
create index if not exists nft_activity_to on nft_activity (to_addr, kind);

-- ------------------------------------------------------------------ names, validators

create table if not exists names (
  name text primary key,
  owner text not null,
  expires_at timestamptz not null,
  records jsonb not null default '{}',
  registered_height bigint not null,
  updated_height bigint not null
);
create index if not exists names_owner on names (owner);

create table if not exists name_primary (
  address text primary key,
  name text not null
);

create table if not exists name_registrations (
  id text primary key,
  name text not null,
  owner text not null,
  years integer not null,
  paid numeric(78,0) not null,
  height bigint not null,
  ts timestamptz not null,
  tx_hash text not null
);
create index if not exists name_registrations_owner on name_registrations (owner);

create table if not exists validators (
  operator text primary key,
  cons_address text unique,                  -- upper hex
  moniker text not null,
  website text,
  voting_power numeric(78,0) not null default 0,
  commission_bps integer not null default 0,
  jailed boolean not null default false,
  status text not null,                      -- bonded | unbonding | unbonded
  updated_at timestamptz not null default now()
);

-- Commit signatures aggregated in 100-block buckets (uptime over 10 000 blocks).
create table if not exists validator_signing (
  cons_address text not null,
  bucket bigint not null,
  signed integer not null default 0,
  total integer not null default 0,
  primary key (cons_address, bucket)
);

-- ------------------------------------------------------------------ activity

create table if not exists activity (
  address text not null,
  id text not null,                          -- height:txIndex:n
  height bigint not null,
  tx_index integer not null,
  ts timestamptz not null,
  tx_hash text not null,
  kind text not null,
  summary text not null,
  amounts jsonb not null default '[]',
  counterparty text,
  app text,
  success boolean not null,
  primary key (address, id)
);
create index if not exists activity_address on activity (address, height desc, tx_index desc, id desc);
create index if not exists activity_kind on activity (address, kind);

-- ------------------------------------------------------------------ social layer, moderation, auth

create table if not exists profiles (
  address text primary key,
  display_name text,
  bio text,
  avatar text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists x_links (
  address text primary key,
  x_user_id text not null unique,
  handle text not null,
  x_created_at timestamptz,
  followers integer,
  linked_at timestamptz not null default now()
);

create table if not exists comments (
  id bigserial primary key,
  ta text not null,
  author text not null,
  body text not null,
  image_url text,
  parent_id bigint references comments (id) on delete set null,
  likes integer not null default 0,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by text
);
create index if not exists comments_ta on comments (ta, id desc) where deleted_at is null;
create index if not exists comments_author on comments (author, created_at desc);

create table if not exists comment_likes (
  comment_id bigint not null references comments (id) on delete cascade,
  address text not null,
  created_at timestamptz not null default now(),
  primary key (comment_id, address)
);

create table if not exists token_profiles (
  ta text primary key,
  banner text,
  links jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  updated_by text not null
);

create table if not exists watchlists (
  address text primary key,
  tas text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table if not exists terminal_settings (
  address text primary key,
  settings jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists tracked_wallets (
  address text primary key,
  wallets jsonb not null default '[]',
  updated_at timestamptz not null default now()
);

create table if not exists reports (
  id bigserial primary key,
  reporter text not null,
  kind text not null,
  target_id text not null,
  reason text not null,
  note text,
  status text not null default 'open',       -- open | resolved
  created_at timestamptz not null default now()
);
create index if not exists reports_open on reports (created_at desc) where status = 'open';

create table if not exists moderation_log (
  id bigserial primary key,
  moderator text not null,
  action text not null,
  kind text not null,
  target_id text not null,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists hidden (
  kind text not null,                        -- token | comment | collection | profile
  id text not null,
  reason text,
  by text not null,
  created_at timestamptz not null default now(),
  primary key (kind, id)
);

create table if not exists verified (
  kind text not null,                        -- token | collection
  id text not null,
  by text not null,
  created_at timestamptz not null default now(),
  primary key (kind, id)
);

create table if not exists media (
  sha256 text primary key,
  owner text not null,
  kind text not null,                        -- image | banner
  width integer not null,
  height integer not null,
  bytes integer not null,
  created_at timestamptz not null default now(),
  referenced_at timestamptz
);
create index if not exists media_orphans on media (created_at) where referenced_at is null;

create table if not exists auth_nonces (
  nonce text primary key,
  address text not null,
  message text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists auth_nonces_expiry on auth_nonces (expires_at);

-- ------------------------------------------------------------------ partition helpers

-- Monthly partition of trades that contains ts.
create or replace function ensure_trades_partition(ts timestamptz) returns text
language plpgsql as $$
declare
  start_at timestamptz := date_trunc('month', ts at time zone 'UTC') at time zone 'UTC';
  end_at timestamptz := start_at + interval '1 month';
  part text := 'trades_' || to_char(start_at at time zone 'UTC', 'YYYY_MM');
begin
  if to_regclass(part) is null then
    execute format('create table if not exists %I partition of trades for values from (%L) to (%L)',
      part, start_at, end_at);
  end if;
  return part;
end $$;

-- Partition of events_raw (100 000 heights) that contains h.
create or replace function ensure_events_partition(h bigint) returns text
language plpgsql as $$
declare
  span constant bigint := 100000;
  lo bigint := (h / span) * span;
  part text := 'events_raw_' || lo::text;
begin
  if to_regclass(part) is null then
    execute format('create table if not exists %I partition of events_raw for values from (%s) to (%s)',
      part, lo, lo + span);
  end if;
  return part;
end $$;

-- Active primary name of an address (01 §9: only when the name is active and still owned by it).
create or replace function primary_name(addr text) returns text
language sql stable as $$
  select np.name from name_primary np join names n on n.name = np.name
  where np.address = addr and n.owner = addr and n.expires_at > now()
$$;
