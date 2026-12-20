# Quests (P17): manual setup

Everything a person has to do once by hand to run the campaign on devnet or testnet. Local runs need
only the README's "Run" section. Steps marked **UNVERIFIED** were written from the providers' public
docs and have not been run against the live dashboards yet.

## 1. What you need

- The Indexer API deployed for the network (P06) with `SESSION_SECRET`, `INTERNAL_TOKEN` and, for
  Link X, `X_CLIENT_ID` / `X_CLIENT_SECRET` (`services/api/SETUP.md`). The quests site must be a
  subdomain of the same `{DOMAIN}` so the `degen_session` cookie (`Domain=.{DOMAIN}`) reaches it.
- A Supabase project (Postgres only: no Supabase Auth, no client keys in the app).
- A Netlify site for `quests.{DOMAIN}`.
- A badge minter wallet with a little DEGEN for gas.
- Node 22 and pnpm on the machine you run the tools from (`pnpm i` at the repo root).

## 2. Supabase: database and migrations (**UNVERIFIED** dashboard labels)

1. Create a project. Region close to the Netlify functions region (US East by default).
2. Project Settings → Database → Connection string → **Transaction pooler** (port `6543`). Use it as
   `SUPABASE_DB_URL`, with the database password filled in and `?sslmode=require` appended. The
   functions open short-lived connections without prepared statements, which the transaction pooler
   needs.
3. Apply the migrations **in order**, from a terminal at the repo root:

   ```bash
   SUPABASE_DB_URL='postgres://…:6543/postgres?sslmode=require' pnpm --filter @degen/quests db:migrate
   ```

   | Order | File                 | What                                                                                     |
   | ----- | -------------------- | ---------------------------------------------------------------------------------------- |
   | 1     | `0001_schema.sql`    | tables, indexes, RLS on every table, privileges revoked from `anon` and `authenticated`  |
   | 2     | `0002_functions.sql` | the SQL functions (credit, quests, referrals, daily, leaderboard, badges, admin, limits) |
   | 3     | `0003_season1.sql`   | Season 1 (inactive), its quests, badges and the tuning in `app_config`                   |

   Every file is idempotent and runs in one transaction, so running the tool again is safe. The SQL
   editor works too: paste the files in the same order.

4. Check the lockdown: Table Editor shows RLS **enabled** on every table and there are no policies.
   With the project's `anon` key, `GET https://<ref>.supabase.co/rest/v1/profiles` must return no rows
   or a permission error. Only the functions (through `SUPABASE_DB_URL`) see the data.

## 3. Netlify: the site and its env (**UNVERIFIED** until the first deploy)

1. New site from the repo. Base directory `apps/quests`; build command and publish directory come from
   `netlify.toml` (`pnpm build`, `dist`, functions in `netlify/functions`).
2. Domain: `quests.{DOMAIN}` (the same apex as the API, see §1).
3. Environment variables (Site settings → Environment variables), all **server-only**:

   | Variable                | Value                                                                                            |
   | ----------------------- | ------------------------------------------------------------------------------------------------ |
   | `DEGEN_ENV`             | `devnet` or `testnet`                                                                            |
   | `SUPABASE_DB_URL`       | the pooler string from §2                                                                        |
   | `SESSION_SECRET`        | **exactly** the API's `SESSION_SECRET` (≥ 32 characters); otherwise every request is signed out  |
   | `INTERNAL_TOKEN`        | **exactly** the API's `INTERNAL_TOKEN` (≥ 24 characters)                                         |
   | `INDEXER_URL`           | origin of the API serving `/v1/internal/*`, e.g. `https://api.{DOMAIN}` (empty = config default) |
   | `BADGE_MINTER_MNEMONIC` | the minter key from §5                                                                           |
   | `ALLOWED_ORIGINS`       | empty unless another origin must POST (deploy previews)                                          |

4. Deploy, then open `https://quests.{DOMAIN}/api/health`: `{"ok":true,"missingEnv":[]}`.
5. The scheduled function `cron` (every minute) shows under Functions; its log line reads
   `quests cron: pruned … minted …`.

### The internal API allowlist

The API admits `/v1/internal/*` only from `INTERNAL_ALLOWED_IPS` (empty = private networks only,
02 §12.1). Netlify Functions call out from changing public IPs (**UNVERIFIED**: Netlify publishes no
fixed egress range on standard plans), so a private-only allowlist refuses them: Verify answers 502
and `GET /api/state` still works. Pick one:

- **Testnet default:** set `INTERNAL_ALLOWED_IPS=0.0.0.0/0,::/0` on the API and rely on the token: use a
  random 48+ character `INTERNAL_TOKEN` (`openssl rand -hex 32`), compared in constant time, and
  rotate it on both sides if it may have leaked. The open allowlist only reaches the read-only
  checks: the moderation route `POST /v1/internal/hidden` keeps its own `INTERNAL_ADMIN_ALLOWED_IPS`
  (private networks when unset), so a leaked token cannot hide content from the internet (P19).
- **Stricter:** route the functions through a fixed-IP egress (a small proxy on the P04 servers) and
  list that IP.

## 4. Starting and running a season

```bash
# from the repo root, with SUPABASE_DB_URL in apps/quests/.env or the environment
pnpm --filter @degen/quests season:start --id s1 --starts 2027-01-10T16:00:00Z --days 56
pnpm --filter @degen/quests season:start --stop        # ends the active season
```

Only one season is active. On-chain quests count activity from `starts_at`, so activity before the
start does not count. Tuning lives in `app_config` (SQL editor, values are JSON):

| Key                      | Default      | Meaning                                                                                                                     |
| ------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `min_trade_udegen`       | `"10000000"` | swaps and curve buys below 10 DEGEN do not count (anti-wash)                                                                |
| `ref_required_onchain`   | `5`          | on-chain quests an invitee completes to qualify                                                                             |
| `ref_min_x_age_days`     | `30`         | the invitee's X account age                                                                                                 |
| `ref_min_followers`      | `10`         | the invitee's X followers                                                                                                   |
| `ref_reward`             | `300`        | referral points when no active `invite` quest exists                                                                        |
| `daily_max_mult10`       | `20`         | daily streak multiplier cap in tenths (×2)                                                                                  |
| `sybil_max_funded`       | `20`         | a first funder that funded more addresses marks a cluster for review                                                        |
| `sybil_funder_allowlist` | `[]`         | funders that never mark a cluster (bridge accounts…)                                                                        |
| `faucet_addresses`       | `[]`         | **set this:** the faucet hot address(es); "Get test DEGEN" needs one of them as first funder, and they never mark a cluster |
| `rate_address_per_min`   | `30`         | write requests per address per minute                                                                                       |
| `rate_ip_per_min`        | `120`        | write requests per IP per minute                                                                                            |
| `rate_badge_per_hour`    | `20`         | badge claims per address per hour                                                                                           |

```sql
update app_config set value = '["maw1…faucet"]' where key = 'faucet_addresses';
```

Quests are rows of `quests`: change `title`, `description`, `reward`, `active`, `sort` or
`action_url` in the SQL editor; the app reads them on the next request. Social quests need real links:

- `s1-follow-x` and `s1-join-telegram` stay hidden while `brand.x` / `brand.telegram` in
  `packages/config/chain.json` are placeholders. Set them, run `pnpm codegen`, redeploy.
- `s1-repost-launch` needs the launch post id:
  `update quests set action_url = 'x:repost:<status id>', active = true where id = 's1-repost-launch';`

**Points have no promised value.** The genesis "campaign" allocation (held by the operations key)
is not paid out by P17; any later payout is a separate, explicit decision.

## 5. Badges: the minter key and the collections

1. Create a new wallet for the minter (any Degen wallet; write the 24 words down offline). It is the
   only server key of the block: give it gas only (for example 50 DEGEN) and nothing else.
2. Put the mnemonic into Netlify as `BADGE_MINTER_MNEMONIC` and into your local `apps/quests/.env`.
3. Create the season's collections once (needs `SUPABASE_DB_URL`, `DEGEN_ENV` and the mnemonic):

   ```bash
   pnpm --filter @degen/quests badges:create --season s1
   ```

   Each badge gets an x/nftlaunch collection with `transferable=false`, `admin_mint=true` and no mint
   phases; art and metadata point at `https://quests.{DOMAIN}/api/badges/<id>/…`. The salt is derived
   from the badge id, so a re-run finds existing collections instead of creating new ones.

4. Watch the minter balance: every claim batch costs gas. Top it up from the operations key.
5. If the mnemonic ever leaks (a chat, a log, a screenshot): create a new wallet, run `badges:create`
   for the **next** season with it, move the remaining gas out of the old one and replace the env.
   Existing collections can only be minted by their creator.

## 6. Anti-sybil review

```bash
pnpm --filter @degen/quests admin flagged                      # held addresses
pnpm --filter @degen/quests admin review <address> ok          # clear: on-chain quests and referrals count again
pnpm --filter @degen/quests admin review <address> banned      # keep off the board
pnpm --filter @degen/quests admin recalc --season s1           # rebuild balances from the ledger
```

Every action is written to `admin_log` with `--as <name>` (default: your OS user).

## 7. Error → cause

| What you see                                                  | Cause                                                                                   | Fix                                                                                      |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `/api/health` 503 `missingEnv: [...]`                         | a required variable is empty                                                            | set it on Netlify (§3) and redeploy                                                      |
| everyone stays signed out in Quests while signed in elsewhere | `SESSION_SECRET` differs from the API's, or the site is not on `.{DOMAIN}`              | copy the API's value exactly; use `quests.{DOMAIN}`                                      |
| Verify: "The server had a problem" (502)                      | the API refuses `/v1/internal/*`: IP allowlist, wrong `INTERNAL_TOKEN` or `INDEXER_URL` | §3 "The internal API allowlist"; compare the token; check the origin                     |
| Verify of an on-chain quest stays "Not done yet" after the tx | the indexer lags, or the action happened before the season start                        | wait a block and retry; check `/v1/status` `indexerLagBlocks`; check `seasons.starts_at` |
| "Held for a manual review"                                    | the first funder funded more than `sybil_max_funded` addresses                          | §6 `admin review`; add the faucet to `faucet_addresses`                                  |
| "Get test DEGEN" never completes                              | `faucet_addresses` does not contain the faucet hot address                              | §4 `update app_config …`                                                                 |
| Follow / Telegram / Repost quests are missing                 | `brand.x`, `brand.telegram` are placeholders, or no repost id                           | §4 social quests                                                                         |
| "This X account already joined with another address."         | one X account, one address                                                              | expected; the user signs in with the first address                                       |
| "No season is running right now."                             | no active season, or now is outside its dates                                           | §4 `season:start`                                                                        |
| Badge: "… is not configured: set …" (503)                     | no `BADGE_MINTER_MNEMONIC`, or the badge has no collection yet                          | §5                                                                                       |
| Badge stuck at MINTING…                                       | the minter is out of gas or the RPC is down; the cron retries up to 3 times             | top up the minter; check `badge_claims.error`; the user can claim a failed badge again   |
| 403 on every POST                                             | the page's origin is not `https://*.{DOMAIN}` (a deploy preview)                        | add the preview origin to `ALLOWED_ORIGINS`                                              |
| 429 "Too many requests"                                       | the address or IP passed its per-minute limit                                           | wait; tune `rate_*` in `app_config`                                                      |

## 8. Manual checks after a deploy

1. `/api/health` is ok; the cron function ran in the last minutes.
2. Sign in on the hub, open Quests: the gate shows step 3 (Link X) or the grid; no second sign-in.
3. Link X, join with a `?ref=` link from another account, check `profiles.referrer`.
4. Get test DEGEN from the faucet, Verify "Get test DEGEN".
5. Deploy a coin in Pump from the GO link (`?ref=quests` in the URL), Verify.
6. Claim the Recruit badge, see it in the wallet, try to send it: the wallet shows the chain refusal.
7. With the `anon` key, the Supabase REST API returns nothing (§2.4).
