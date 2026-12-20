-- Quests (P17) · 0001 · schema.
-- Idempotent: every statement can run again on an existing database.
-- Access is server-only: the Netlify Functions connect with the database owner role; Supabase's
-- `anon` and `authenticated` roles get nothing (RLS on, no policies, privileges revoked), so the
-- public PostgREST endpoint of the project exposes no quest data and no function.

-- Supabase creates these roles; a plain Postgres (localnet, CI) does not.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin;
  end if;
end $$;

-- ---------------------------------------------------------------- seasons and quests

create table if not exists seasons (
  id text primary key check (id ~ '^[a-z0-9-]{1,32}$'),
  name text not null check (length(name) between 1 and 64),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  active boolean not null default false,
  check (ends_at > starts_at)
);
-- at most one active season
create unique index if not exists seasons_one_active on seasons (active) where active;

create table if not exists quests (
  id text primary key check (id ~ '^[a-z0-9-]{1,48}$'),
  season_id text not null references seasons (id),
  grp text not null check (length(grp) between 1 and 32),
  -- the indexer quest type (02 §12.1) for `onchain`; `x_linked` / `faucet_funded` for `meta`;
  -- `social` for `timer` and `link`; `invite`; `daily`
  kind text not null check (kind ~ '^[a-z_]{1,32}$'),
  title text not null check (length(title) between 1 and 80),
  description text not null default '' check (length(description) <= 400),
  -- `app:<app>[/<path>]` (canonical app link, 02 §8), `x:follow`, `x:repost:<post id>`,
  -- `x:quote`, `brand:telegram`, an `https://` URL, or '' (no action)
  action_url text not null default '' check (length(action_url) <= 512),
  params jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object'),
  reward integer not null check (reward >= 0 and reward <= 1000000),
  verification text not null
    check (verification in ('onchain', 'meta', 'timer', 'link', 'invite', 'daily')),
  repeatable boolean not null default false,
  cooldown_h integer not null default 0 check (cooldown_h between 0 and 8760),
  min_wait_sec integer not null default 0 check (min_wait_sec between 0 and 86400),
  active boolean not null default true,
  sort integer not null default 0,
  app text not null default '' check (app ~ '^[a-z]{0,16}$')
);
create index if not exists quests_season on quests (season_id, sort);

-- ---------------------------------------------------------------- people

create table if not exists profiles (
  address text primary key check (address ~ '^[a-z0-9]{1,32}1[02-9ac-hj-np-z]{38}$'),
  x_user_id text unique,
  x_handle text check (x_handle is null or x_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  x_created_at timestamptz,
  x_followers integer,
  ref_code text not null unique check (ref_code ~ '^[a-z0-9]{6,16}$'),
  referrer text references profiles (address),
  created_at timestamptz not null default now(),
  -- `sybil`: {funder, funded, at} set by the cluster check; `review`: 'ok' | 'banned' set by an admin
  flags jsonb not null default '{}'::jsonb check (jsonb_typeof(flags) = 'object'),
  check (referrer is null or referrer <> address)
);
create index if not exists profiles_flagged on profiles ((flags ? 'sybil'));

create table if not exists quest_progress (
  address text not null references profiles (address),
  quest_id text not null references quests (id),
  opened_at timestamptz,
  completed_at timestamptz,
  count integer not null default 0,
  evidence jsonb not null default '[]'::jsonb,
  -- last on-chain check, for "in progress (x/y)"
  progress integer,
  target integer,
  checked_at timestamptz,
  primary key (address, quest_id)
);
create index if not exists quest_progress_quest on quest_progress (quest_id) where count > 0;

-- one X post proves one completion of a `link` quest
create table if not exists link_claims (
  quest_id text not null references quests (id),
  status_id text not null check (status_id ~ '^[0-9]{1,25}$'),
  address text not null references profiles (address),
  created_at timestamptz not null default now(),
  primary key (quest_id, status_id)
);

-- ---------------------------------------------------------------- points

-- Every credit is a ledger row with a unique idempotency key:
-- `quest:<addr>:<quest>[:<n>]`, `daily:<addr>:<yyyy-mm-dd>`, `ref:<referred>`.
create table if not exists ledger (
  id bigserial primary key,
  address text not null references profiles (address),
  season_id text not null references seasons (id),
  amount integer not null check (amount > 0),
  reason text not null check (length(reason) between 1 and 80),
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists ledger_address on ledger (address, season_id);
create index if not exists ledger_season on ledger (season_id);

-- Cache of sum(ledger.amount) per season, written in the same transaction as the ledger row.
-- `off_board` hides an address from the leaderboard (set by admin_recalc from the flags).
create table if not exists balances (
  season_id text not null references seasons (id),
  address text not null references profiles (address),
  points bigint not null default 0,
  updated_at timestamptz not null default now(),
  off_board boolean not null default false,
  primary key (season_id, address)
);
create index if not exists balances_rank
  on balances (season_id, points desc, updated_at asc, address asc) where not off_board;

create table if not exists referrals (
  referrer text not null references profiles (address),
  referred text not null unique references profiles (address),
  status text not null default 'pending' check (status in ('pending', 'qualified')),
  created_at timestamptz not null default now(),
  qualified_at timestamptz,
  check (referrer <> referred)
);
create index if not exists referrals_referrer on referrals (referrer);

create table if not exists daily (
  address text not null references profiles (address),
  day date not null,
  streak integer not null check (streak >= 1),
  primary key (address, day)
);

-- ---------------------------------------------------------------- badges

create table if not exists badges (
  id text primary key check (id ~ '^[a-z0-9-]{1,48}$'),
  season_id text not null references seasons (id),
  -- x/nftlaunch collection (transferable=false, admin_mint=true) created by the badge minter key;
  -- null until `pnpm --filter @degen/quests badges:create` has created it
  collection text,
  -- NFT ids come from the chain: sequential within the collection, one NFT per holder
  nft_id_rule text not null default 'sequential' check (nft_id_rule in ('sequential')),
  symbol text not null check (symbol ~ '^[A-Z0-9]{1,10}$'),
  title text not null check (length(title) between 1 and 64),
  description text not null default '' check (length(description) <= 400),
  -- every key must hold: {"onchain": n, "points": n, "referrals": n, "streak": n, "quests": [ids]}
  criteria jsonb not null check (jsonb_typeof(criteria) = 'object'),
  sort integer not null default 0,
  active boolean not null default true
);

create table if not exists badge_claims (
  address text not null references profiles (address),
  badge_id text not null references badges (id),
  -- queued → sending (tx_hash set right before the broadcast) → minted | failed
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'minted', 'failed')),
  tx_hash text,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (address, badge_id)
);
create index if not exists badge_claims_queue
  on badge_claims (created_at) where status in ('queued', 'sending');

-- One badge minter at a time (the key's sequence): a lease row instead of an advisory lock, because
-- the Supabase transaction pooler does not keep session locks between statements.
create table if not exists minter_lease (
  id integer primary key check (id = 1),
  holder text,
  until timestamptz not null default 'epoch'
);
insert into minter_lease (id) values (1) on conflict do nothing;

-- ---------------------------------------------------------------- tuning, limits, audit

create table if not exists app_config (
  key text primary key check (key ~ '^[a-z0-9_]{1,64}$'),
  value jsonb not null
);

-- fixed-window counters of take_rate(); old windows are pruned by the cron function
create table if not exists rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);

create table if not exists admin_log (
  id bigserial primary key,
  admin text not null,
  action text not null,
  target text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists quests_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- lockdown

-- Removes every privilege of the public API roles on the quests objects and turns RLS on with no
-- policies. Each migration calls it at its end, so objects added later are covered too.
create or replace function quests_lockdown() returns void
language plpgsql
set search_path = public
as $$
declare
  t text;
  f record;
begin
  foreach t in array array[
    'seasons', 'quests', 'profiles', 'quest_progress', 'link_claims', 'ledger', 'balances',
    'referrals', 'daily', 'badges', 'badge_claims', 'minter_lease', 'app_config', 'rate_limits',
    'admin_log', 'quests_migrations'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
  revoke all on all sequences in schema public from anon, authenticated;
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'quests_lockdown', 'cfg', 'cfg_int', 'credit', 'ensure_profile', 'open_quest',
      'save_progress', 'complete_quest', 'claim_link', 'qualify_referral', 'daily_checkin',
      'leaderboard', 'my_rank', 'badge_facts', 'claim_badge', 'flag_profile', 'admin_review',
      'admin_recalc', 'take_rate', 'prune_rate_limits', 'profile_held'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

select quests_lockdown();
insert into quests_migrations (name) values ('0001_schema') on conflict do nothing;
