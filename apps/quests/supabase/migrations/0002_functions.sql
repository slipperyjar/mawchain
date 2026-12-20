-- Quests (P17) · 0002 · SQL functions.
-- `security definer set search_path = public`; callable only by the owner and `service_role`
-- (quests_lockdown at the end). Business outcomes come back as a result code, not as an error, so
-- the functions can map them to HTTP answers; errors are reserved for bugs and bad input.

-- ---------------------------------------------------------------- tuning

-- app_config value of `p_key`, else `p_default`.
create or replace function cfg(p_key text, p_default jsonb) returns jsonb
language sql stable security definer set search_path = public
as $$ select coalesce((select value from app_config where key = p_key), p_default) $$;

create or replace function cfg_int(p_key text, p_default integer) returns integer
language sql stable security definer set search_path = public
as $$ select (cfg(p_key, to_jsonb(p_default)) #>> '{}')::integer $$;

-- ---------------------------------------------------------------- ledger

-- The only way points are added: a ledger row with a unique idempotency key and the balance cache
-- in the same transaction. False when the key was already used (a repeated credit is a no-op).
create or replace function credit(
  p_address text, p_season text, p_amount integer, p_reason text, p_key text
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
begin
  if p_amount <= 0 then
    return false;
  end if;
  insert into ledger (address, season_id, amount, reason, idempotency_key)
  values (p_address, p_season, p_amount, p_reason, p_key)
  on conflict (idempotency_key) do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  insert into balances as b (season_id, address, points, updated_at)
  values (p_season, p_address, p_amount, now())
  on conflict (season_id, address)
  do update set points = b.points + excluded.points, updated_at = excluded.updated_at;
  return true;
end $$;

-- ---------------------------------------------------------------- profiles and referrals

-- Creates the profile of a signed-in address with a linked X account, or refreshes its X data.
-- The referrer (from `?ref=CODE`) is bound once, at creation, and never changes afterwards.
-- o_result: 'created' | 'exists' | 'x_taken' (this X account belongs to another profile).
create or replace function ensure_profile(
  p_address text, p_x_user_id text, p_handle text, p_x_created_at timestamptz,
  p_followers integer, p_ref text
) returns table (o_result text, o_code text, o_referrer text)
language plpgsql security definer set search_path = public
as $$
declare
  v_ref text;
  v_code text;
  v_try integer := 0;
begin
  if exists (select 1 from profiles where x_user_id = p_x_user_id and address <> p_address) then
    return query select 'x_taken'::text, null::text, null::text;
    return;
  end if;
  if exists (select 1 from profiles where address = p_address) then
    update profiles
       set x_user_id = p_x_user_id, x_handle = p_handle, x_created_at = p_x_created_at,
           x_followers = p_followers
     where address = p_address;
    return query select 'exists'::text, p.ref_code, p.referrer from profiles p
      where p.address = p_address;
    return;
  end if;
  if p_ref is not null and p_ref ~ '^[a-z0-9]{6,16}$' then
    select p.address into v_ref from profiles p where p.ref_code = p_ref;
    if v_ref = p_address then
      v_ref := null;
    end if;
  end if;
  loop
    v_code := substr(md5(gen_random_uuid()::text), 1, 8);
    begin
      insert into profiles (address, x_user_id, x_handle, x_created_at, x_followers, ref_code, referrer)
      values (p_address, p_x_user_id, p_handle, p_x_created_at, p_followers, v_code, v_ref);
      exit;
    exception when unique_violation then
      if exists (select 1 from profiles where address = p_address) then
        return query select 'exists'::text, p.ref_code, p.referrer from profiles p
          where p.address = p_address;
        return;
      end if;
      if exists (select 1 from profiles where x_user_id = p_x_user_id) then
        return query select 'x_taken'::text, null::text, null::text;
        return;
      end if;
      v_try := v_try + 1;
      if v_try > 8 then
        raise;
      end if;
    end;
  end loop;
  if v_ref is not null then
    insert into referrals (referrer, referred) values (v_ref, p_address) on conflict do nothing;
  end if;
  return query select 'created'::text, v_code, v_ref;
end $$;

-- True when the profile is held for manual review (cluster flag without an 'ok' verdict) or banned.
create or replace function profile_held(p_flags jsonb) returns boolean
language sql immutable set search_path = public
as $$
  select coalesce(p_flags ->> 'review', '') = 'banned'
      or (p_flags ? 'sybil' and coalesce(p_flags ->> 'review', '') <> 'ok')
$$;

-- Qualifies the referral of `p_referred` once the invitee has completed enough on-chain quests and
-- its X account is old and followed enough; credits the referrer once (`ref:<referred>`).
-- Returns 'none' | 'already' | 'review' | 'x_too_new' | 'x_few_followers' | 'not_yet' |
-- 'no_season' | 'qualified'.
create or replace function qualify_referral(p_referred text) returns text
language plpgsql security definer set search_path = public
as $$
declare
  r referrals;
  p profiles;
  v_season text;
  v_done integer;
  v_invite text;
  v_reward integer;
begin
  select * into r from referrals where referred = p_referred for update;
  if not found then
    return 'none';
  end if;
  if r.status = 'qualified' then
    return 'already';
  end if;
  select * into p from profiles where address = p_referred;
  if profile_held(p.flags) then
    return 'review';
  end if;
  if p.x_created_at is null
     or p.x_created_at > now() - make_interval(days => cfg_int('ref_min_x_age_days', 30)) then
    return 'x_too_new';
  end if;
  if coalesce(p.x_followers, 0) < cfg_int('ref_min_followers', 10) then
    return 'x_few_followers';
  end if;
  select count(*) into v_done
    from quest_progress qp join quests q on q.id = qp.quest_id
   where qp.address = p_referred and qp.count > 0 and q.verification = 'onchain';
  if v_done < cfg_int('ref_required_onchain', 5) then
    return 'not_yet';
  end if;
  select s.id into v_season from seasons s
   where s.active and now() >= s.starts_at and now() < s.ends_at limit 1;
  if v_season is null then
    return 'no_season';
  end if;
  select q.id, q.reward into v_invite, v_reward from quests q
   where q.season_id = v_season and q.verification = 'invite' and q.active
   order by q.sort limit 1;
  v_reward := coalesce(v_reward, cfg_int('ref_reward', 300));
  update referrals set status = 'qualified', qualified_at = now() where referred = p_referred;
  perform credit(r.referrer, v_season, v_reward, 'referral', 'ref:' || p_referred);
  if v_invite is not null then
    insert into quest_progress as qp (address, quest_id, count, completed_at)
    values (r.referrer, v_invite, 1, now())
    on conflict (address, quest_id)
    do update set count = qp.count + 1, completed_at = now();
  end if;
  return 'qualified';
end $$;

-- Sets the cluster flag (first one wins; a later check does not overwrite the evidence).
create or replace function flag_profile(p_address text, p_flag jsonb) returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  update profiles set flags = flags || jsonb_build_object('sybil', p_flag)
   where address = p_address and not (flags ? 'sybil');
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

-- ---------------------------------------------------------------- quests

-- Starts the server timer of a quest (the first open counts; later opens keep it).
-- Returns the timer start, or null when the quest is not active or there is no profile.
create or replace function open_quest(p_address text, p_quest text) returns timestamptz
language plpgsql security definer set search_path = public
as $$
declare
  v_at timestamptz;
begin
  if not exists (
    select 1 from quests q join seasons s on s.id = q.season_id
     where q.id = p_quest and q.active and s.active and now() >= s.starts_at and now() < s.ends_at
  ) or not exists (select 1 from profiles where address = p_address) then
    return null;
  end if;
  insert into quest_progress as qp (address, quest_id, opened_at)
  values (p_address, p_quest, now())
  on conflict (address, quest_id)
  do update set opened_at = coalesce(qp.opened_at, excluded.opened_at)
  returning qp.opened_at into v_at;
  return v_at;
end $$;

-- Remembers the last on-chain check (for "in progress (x/y)").
create or replace function save_progress(
  p_address text, p_quest text, p_progress integer, p_target integer
) returns void
language sql security definer set search_path = public
as $$
  insert into quest_progress as qp (address, quest_id, progress, target, checked_at)
  values (p_address, p_quest, p_progress, p_target, now())
  on conflict (address, quest_id)
  do update set progress = excluded.progress, target = excluded.target, checked_at = now()
$$;

-- Credits one completion of a quest. The caller has already verified the evidence (on-chain check,
-- X meta, post link); the timer of `timer` quests is enforced here, against the database clock.
-- `p_seen` is the completion count the caller saw when it verified: a concurrent completion makes
-- the call 'already' instead of crediting twice for one action.
-- o_result: 'credited' | 'already' | 'cooldown' | 'not_opened' | 'wait' | 'inactive' | 'no_profile'.
create or replace function complete_quest(
  p_address text, p_quest text, p_evidence jsonb, p_seen integer default null
) returns table (o_result text, o_credited integer, o_count integer, o_retry_at timestamptz)
language plpgsql security definer set search_path = public
as $$
declare
  q quests;
  s seasons;
  pr quest_progress;
  v_n integer;
  v_ok boolean;
  v_ready timestamptz;
begin
  select * into q from quests where id = p_quest;
  if not found or not q.active or q.verification in ('invite', 'daily') then
    return query select 'inactive'::text, 0, 0, null::timestamptz;
    return;
  end if;
  select * into s from seasons where id = q.season_id;
  if not s.active or now() < s.starts_at or now() >= s.ends_at then
    return query select 'inactive'::text, 0, 0, null::timestamptz;
    return;
  end if;
  if not exists (select 1 from profiles where address = p_address) then
    return query select 'no_profile'::text, 0, 0, null::timestamptz;
    return;
  end if;
  insert into quest_progress (address, quest_id) values (p_address, p_quest)
  on conflict do nothing;
  select * into pr from quest_progress
   where address = p_address and quest_id = p_quest for update;
  if (pr.count > 0 and not q.repeatable) or (p_seen is not null and pr.count <> p_seen) then
    return query select 'already'::text, 0, pr.count, null::timestamptz;
    return;
  end if;
  if q.repeatable and pr.completed_at is not null and q.cooldown_h > 0 then
    v_ready := pr.completed_at + make_interval(hours => q.cooldown_h);
    if now() < v_ready then
      return query select 'cooldown'::text, 0, pr.count, v_ready;
      return;
    end if;
  end if;
  if q.verification = 'timer' then
    if pr.opened_at is null then
      return query select 'not_opened'::text, 0, pr.count, null::timestamptz;
      return;
    end if;
    v_ready := pr.opened_at + make_interval(secs => q.min_wait_sec);
    if now() < v_ready then
      return query select 'wait'::text, 0, pr.count, v_ready;
      return;
    end if;
  end if;
  v_n := pr.count + 1;
  v_ok := credit(
    p_address, q.season_id, q.reward, 'quest:' || p_quest,
    'quest:' || p_address || ':' || p_quest || case when q.repeatable then ':' || v_n else '' end
  );
  update quest_progress
     set count = v_n, completed_at = now(), evidence = coalesce(p_evidence, '[]'::jsonb),
         opened_at = case when q.repeatable then null else opened_at end
   where address = p_address and quest_id = p_quest;
  if q.verification = 'onchain' then
    perform qualify_referral(p_address);
  end if;
  return query select 'credited'::text, case when v_ok then q.reward else 0 end, v_n,
    null::timestamptz;
end $$;

-- Binds an X post to one address for a `link` quest. True when the post is free or already this
-- address's.
create or replace function claim_link(p_address text, p_quest text, p_status_id text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_owner text;
begin
  insert into link_claims (quest_id, status_id, address) values (p_quest, p_status_id, p_address)
  on conflict (quest_id, status_id) do nothing;
  select address into v_owner from link_claims where quest_id = p_quest and status_id = p_status_id;
  return v_owner = p_address;
end $$;

-- Daily check-in: one per UTC day; the streak grows on consecutive days and multiplies the base
-- reward (the active `daily` quest's reward) by 1.0, 1.1, 1.2 … up to `daily_max_mult10` / 10
-- (default ×2). Integer math, rounded down.
-- o_result: 'credited' | 'already' | 'inactive' | 'no_profile'.
create or replace function daily_checkin(p_address text)
returns table (o_result text, o_streak integer, o_credited integer, o_day date)
language plpgsql security definer set search_path = public
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_season text;
  q quests;
  v_prev integer;
  v_streak integer;
  v_amount integer;
  v_n integer;
begin
  select s.id into v_season from seasons s
   where s.active and now() >= s.starts_at and now() < s.ends_at limit 1;
  if v_season is null then
    return query select 'inactive'::text, 0, 0, v_day;
    return;
  end if;
  select * into q from quests
   where season_id = v_season and verification = 'daily' and active order by sort limit 1;
  if not found then
    return query select 'inactive'::text, 0, 0, v_day;
    return;
  end if;
  if not exists (select 1 from profiles where address = p_address) then
    return query select 'no_profile'::text, 0, 0, v_day;
    return;
  end if;
  select d.streak into v_prev from daily d where d.address = p_address and d.day = v_day - 1;
  v_streak := coalesce(v_prev, 0) + 1;
  insert into daily (address, day, streak) values (p_address, v_day, v_streak)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return query select 'already'::text, d.streak, 0, v_day from daily d
      where d.address = p_address and d.day = v_day;
    return;
  end if;
  v_amount := (q.reward * least(10 + v_streak - 1, cfg_int('daily_max_mult10', 20))) / 10;
  perform credit(p_address, v_season, v_amount, 'daily', 'daily:' || p_address || ':' || v_day::text);
  insert into quest_progress as qp (address, quest_id, count, completed_at)
  values (p_address, q.id, 1, now())
  on conflict (address, quest_id) do update set count = qp.count + 1, completed_at = now();
  return query select 'credited'::text, v_streak, v_amount, v_day;
end $$;

-- ---------------------------------------------------------------- leaderboard

-- Top of a season: ties go to whoever reached the score first. Off-board addresses are skipped.
create or replace function leaderboard(p_season text, p_limit integer)
returns table (o_rank bigint, o_address text, o_handle text, o_points bigint)
language sql stable security definer set search_path = public
as $$
  select row_number() over (order by b.points desc, b.updated_at asc, b.address asc),
         b.address, p.x_handle, b.points
    from balances b join profiles p on p.address = b.address
   where b.season_id = p_season and not b.off_board and b.points > 0
   order by b.points desc, b.updated_at asc, b.address asc
   limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

-- Rank of one address (null while off the board or without points) and its points.
create or replace function my_rank(p_address text, p_season text)
returns table (o_rank bigint, o_points bigint, o_off_board boolean)
language sql stable security definer set search_path = public
as $$
  select case when b.off_board or b.points <= 0 then null else (
           select count(*) + 1 from balances o
            where o.season_id = b.season_id and not o.off_board and o.points > 0
              and (o.points > b.points
                   or (o.points = b.points and (o.updated_at < b.updated_at
                       or (o.updated_at = b.updated_at and o.address < b.address))))
         ) end,
         b.points, b.off_board
    from balances b
   where b.season_id = p_season and b.address = p_address
$$;

-- ---------------------------------------------------------------- badges

-- What the badge criteria are checked against.
create or replace function badge_facts(p_address text, p_season text)
returns table (o_onchain integer, o_points bigint, o_referrals integer, o_streak integer,
               o_quests text[])
language sql stable security definer set search_path = public
as $$
  select
    (select count(*)::integer from quest_progress qp join quests q on q.id = qp.quest_id
      where qp.address = p_address and qp.count > 0 and q.verification = 'onchain'
        and q.season_id = p_season),
    coalesce((select b.points from balances b
               where b.season_id = p_season and b.address = p_address), 0),
    (select count(*)::integer from referrals r
      where r.referrer = p_address and r.status = 'qualified'),
    coalesce((select max(d.streak) from daily d where d.address = p_address), 0),
    coalesce((select array_agg(qp.quest_id order by qp.quest_id) from quest_progress qp
               where qp.address = p_address and qp.count > 0), array[]::text[])
$$;

-- Queues a badge mint once per (address, badge); a repeated claim returns the existing row.
-- A failed claim is queued again.
create or replace function claim_badge(p_address text, p_badge text)
returns setof badge_claims
language plpgsql security definer set search_path = public
as $$
begin
  insert into badge_claims (address, badge_id) values (p_address, p_badge)
  on conflict (address, badge_id) do nothing;
  update badge_claims set status = 'queued', error = null, attempts = 0, updated_at = now()
   where address = p_address and badge_id = p_badge and status = 'failed';
  return query select * from badge_claims where address = p_address and badge_id = p_badge;
end $$;

-- ---------------------------------------------------------------- admin

-- Manual review of a flagged address: 'ok' lets its on-chain quests and referral count again,
-- 'banned' keeps it off the board. Logged.
create or replace function admin_review(p_admin text, p_address text, p_verdict text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  if p_verdict not in ('ok', 'banned') then
    raise exception 'verdict must be ok or banned';
  end if;
  update profiles set flags = flags || jsonb_build_object('review', p_verdict)
   where address = p_address;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return false;
  end if;
  insert into admin_log (admin, action, target, detail)
  values (p_admin, 'review', p_address, jsonb_build_object('verdict', p_verdict));
  if p_verdict = 'ok' then
    perform qualify_referral(p_address);
  end if;
  return true;
end $$;

-- Rebuilds a season's balances from the ledger and takes held addresses off the board (and puts
-- cleared ones back). Logged.
create or replace function admin_recalc(p_admin text, p_season text)
returns table (o_rows integer, o_off_board integer)
language plpgsql security definer set search_path = public
as $$
declare
  v_rows integer;
  v_off integer;
begin
  insert into balances as b (season_id, address, points, updated_at)
  select l.season_id, l.address, sum(l.amount), max(l.created_at)
    from ledger l where l.season_id = p_season group by l.season_id, l.address
  on conflict (season_id, address)
  do update set points = excluded.points, updated_at = excluded.updated_at;
  get diagnostics v_rows = row_count;
  update balances b set off_board = profile_held(p.flags)
    from profiles p where p.address = b.address and b.season_id = p_season;
  select count(*) into v_off from balances where season_id = p_season and off_board;
  insert into admin_log (admin, action, target, detail)
  values (p_admin, 'recalc', p_season, jsonb_build_object('rows', v_rows, 'offBoard', v_off));
  return query select v_rows, v_off;
end $$;

-- ---------------------------------------------------------------- rate limits

-- Fixed-window counter: true while `p_key` has been taken at most `p_limit` times in the current
-- window of `p_window_sec` seconds.
create or replace function take_rate(p_key text, p_limit integer, p_window_sec integer)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_start timestamptz := to_timestamp(
    floor(extract(epoch from now()) / p_window_sec) * p_window_sec);
  v_count integer;
begin
  insert into rate_limits as r (key, window_start, count) values (p_key, v_start, 1)
  on conflict (key, window_start) do update set count = r.count + 1
  returning r.count into v_count;
  return v_count <= p_limit;
end $$;

create or replace function prune_rate_limits() returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  delete from rate_limits where window_start < now() - interval '2 days';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

select quests_lockdown();
insert into quests_migrations (name) values ('0002_functions') on conflict do nothing;
