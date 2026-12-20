-- Quests (P17) · 0003 · Season 1 catalog, badges and tuning defaults.
-- Idempotent: existing rows are left alone (edit them in the tables; re-running never resets them).
-- The season is created inactive: start it with `pnpm --filter @degen/quests season:start`
-- (apps/quests/SETUP.md §4), which sets the dates and flips `active`.
-- `{display}` and `{codename}` in titles are filled from @degen/config by the functions.

insert into seasons (id, name, starts_at, ends_at, active)
values ('s1', 'Season 1', now(), now() + interval '56 days', false)
on conflict (id) do nothing;

-- ---------------------------------------------------------------- tuning (app_config)
insert into app_config (key, value) values
  -- volume and count quests only count trades of at least this many base units (10 DEGEN)
  ('min_trade_udegen', '"10000000"'),
  -- referrals: on-chain quests the invitee must complete, and the invitee's X account floor
  ('ref_required_onchain', '5'),
  ('ref_min_x_age_days', '30'),
  ('ref_min_followers', '10'),
  -- fallback referral reward when no active `invite` quest exists
  ('ref_reward', '300'),
  -- daily streak multiplier cap in tenths (20 = ×2)
  ('daily_max_mult10', '20'),
  -- anti-sybil: a first funder that funded more than this many addresses marks a cluster
  ('sybil_max_funded', '20'),
  -- first funders that never mark a cluster (the faucet hot key, bridge accounts…): addresses
  ('sybil_funder_allowlist', '[]'),
  -- addresses whose transfer completes "Get test DEGEN"; empty = any first funding counts
  ('faucet_addresses', '[]'),
  -- rate limits: verify/open/claim calls per address per minute, all calls per IP per minute,
  -- badge claims per address per hour
  ('rate_address_per_min', '30'),
  ('rate_ip_per_min', '120'),
  ('rate_badge_per_hour', '20')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- quests
insert into quests
  (id, season_id, grp, kind, title, description, action_url, params, reward, verification,
   repeatable, cooldown_h, min_wait_sec, active, sort, app)
values
  -- Onboarding
  ('s1-link-x', 's1', 'Onboarding', 'x_linked', 'Link X',
   'Link your X account to your address. One X account, one address.',
   '', '{}', 50, 'meta', false, 0, 0, true, 10, ''),
  ('s1-get-degen', 's1', 'Onboarding', 'faucet_funded', 'Get test {display}',
   'Claim test {display} from the faucet. It pays gas everywhere.',
   'app:faucet', '{}', 50, 'meta', false, 0, 0, true, 20, 'faucet'),
  ('s1-primary-name', 's1', 'Onboarding', 'name_register', 'Set a .{codename} primary name',
   'Claim a name and make it your primary: it replaces your address in every app.',
   'app:names', '{"primary": true}', 150, 'onchain', false, 0, 0, true, 30, 'names'),
  -- Pump
  ('s1-deploy-coin', 's1', 'Pump', 'launch_token', 'Deploy a coin',
   'Launch a coin on a bonding curve.',
   'app:pump/create', '{"count": 1}', 200, 'onchain', false, 0, 0, true, 110, 'pump'),
  ('s1-curve-buys', 's1', 'Pump', 'curve_buy_count', 'Buy on 5 different curves',
   'Buy five different coins that are still on their curve. Your own coins do not count.',
   'app:pump', '{"distinct": 5}', 250, 'onchain', false, 0, 0, true, 120, 'pump'),
  ('s1-coin-graduated', 's1', 'Pump', 'token_graduated', 'Your coin graduated',
   'A coin you deployed sold out its curve and moved into a pool.',
   'app:pump', '{"count": 1}', 500, 'onchain', false, 0, 0, true, 130, 'pump'),
  -- Swap
  ('s1-swap-volume', 's1', 'Swap', 'swap_volume', 'Swap 1,000 {display} of volume',
   'Swap in pools until your volume reaches 1,000 {display}. Small trades do not count.',
   'app:swap', '{"min": "1000000000"}', 250, 'onchain', false, 0, 0, true, 210, 'swap'),
  ('s1-add-liquidity', 's1', 'Swap', 'add_liquidity', 'Add liquidity',
   'Create a pool or add liquidity to one.',
   'app:swap/pools', '{"count": 1}', 200, 'onchain', false, 0, 0, true, 220, 'swap'),
  -- Terminal
  ('s1-terminal-trades', 's1', 'Terminal', 'use_app', 'Make 10 trades in Terminal',
   'Trade ten times from Terminal.',
   'app:trade/pulse', '{"app": "trade", "count": 10}', 300, 'onchain', false, 0, 0, true, 310,
   'trade'),
  -- Bridge
  ('s1-bridge-in', 's1', 'Bridge', 'bridge_in', 'Bridge in',
   'Bring test assets in from Solana devnet or Base Sepolia.',
   'app:bridge', '{"count": 1}', 300, 'onchain', false, 0, 0, true, 410, 'bridge'),
  ('s1-bridge-out', 's1', 'Bridge', 'bridge_out', 'Bridge out',
   'Send assets back out over the bridge.',
   'app:bridge', '{"count": 1}', 300, 'onchain', false, 0, 0, true, 420, 'bridge'),
  -- Market
  ('s1-nft-mint', 's1', 'Market', 'nft_mint', 'Mint an NFT',
   'Mint from any drop on the market.',
   'app:nft', '{"count": 1}', 150, 'onchain', false, 0, 0, true, 510, 'nft'),
  ('s1-nft-trade', 's1', 'Market', 'nft_trade', 'Buy or sell an NFT',
   'Complete one marketplace trade. Trading with yourself does not count.',
   'app:nft', '{"count": 1, "side": "any"}', 200, 'onchain', false, 0, 0, true, 520, 'nft'),
  -- Staking
  ('s1-stake', 's1', 'Staking', 'stake', 'Delegate to a validator',
   'Delegate at least 10 {display} to any validator.',
   'app:scan/validators', '{"min": "10000000"}', 200, 'onchain', false, 0, 0, true, 610, 'scan'),
  -- Validators
  ('s1-validator', 's1', 'Validators', 'validator_active', 'Run a validator for 7 days',
   'Keep an active validator signing for 7 days with at least 95% uptime.',
   'app:docs/validators/run-a-validator/', '{"days": 7, "uptime": 95}', 2000, 'onchain', false, 0,
   0, true, 710, 'docs'),
  -- Social (X intents and a server timer; the quote is checked by its post link)
  ('s1-follow-x', 's1', 'Social', 'social', 'Follow on X',
   'Follow the network account on X, then come back and claim.',
   'x:follow', '{}', 25, 'timer', false, 0, 20, true, 810, ''),
  ('s1-repost-launch', 's1', 'Social', 'social', 'Repost the launch post',
   'Repost the launch post on X, then come back and claim.',
   '', '{}', 25, 'timer', false, 0, 20, false, 820, ''),
  ('s1-join-telegram', 's1', 'Social', 'social', 'Join Telegram',
   'Join the network chat on Telegram, then come back and claim.',
   'brand:telegram', '{}', 25, 'timer', false, 0, 20, true, 830, ''),
  ('s1-quote-ref', 's1', 'Social', 'social', 'Quote with your referral link',
   'Post on X with your referral link, then paste the link to your post.',
   'x:quote', '{}', 75, 'link', false, 0, 0, true, 840, ''),
  -- Daily
  ('s1-daily', 's1', 'Daily', 'daily', 'Daily check-in',
   'Check in once a day. Each day in a row adds ×0.1, up to ×2.',
   '', '{}', 20, 'daily', true, 0, 0, true, 910, ''),
  -- Referral
  ('s1-invite', 's1', 'Referral', 'invite', 'Invite a trencher',
   'Earn when someone you invited completes 5 on-chain quests.',
   'quests:referrals', '{}', 300, 'invite', true, 0, 0, true, 1010, '')
on conflict (id) do nothing;

-- ---------------------------------------------------------------- badges
insert into badges (id, season_id, symbol, title, description, criteria, sort)
values
  ('s1-recruit', 's1', 'S1RCT', 'Season 1 Recruit',
   'Linked X, got test {display} and finished one on-chain quest.',
   '{"quests": ["s1-link-x", "s1-get-degen"], "onchain": 1}', 10),
  ('s1-trencher', 's1', 'S1TRN', 'Season 1 Trencher',
   'Finished 8 on-chain quests in Season 1.',
   '{"onchain": 8}', 20),
  ('s1-recruiter', 's1', 'S1REF', 'Season 1 Recruiter',
   'Brought in 3 people who qualified.',
   '{"referrals": 3}', 30),
  ('s1-regular', 's1', 'S1DLY', 'Season 1 Regular',
   'Checked in 7 days in a row.',
   '{"streak": 7}', 40)
on conflict (id) do nothing;

select quests_lockdown();
insert into quests_migrations (name) values ('0003_season1') on conflict do nothing;
