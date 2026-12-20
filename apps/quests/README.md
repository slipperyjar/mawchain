# @degen/quests — testnet campaign

Quests, points, referrals, a leaderboard and soulbound season badges (block **P17**). The app is a
Vite + React SPA; its backend is a set of Netlify Functions in `netlify/` with a Supabase Postgres
database that only the functions reach. Points track testnet participation. They have no promised
value and are not a token.

Local port: `APP_PORTS.quests` = **3010** (`docs/knowledge/00-overview.md` §6). Contract:
`docs/knowledge/02-interfaces.md` §3.2 (types in `@degen/types/quests`, client `DegenQuests` in
`@degen/sdk/quests`). Manual setup (Supabase, Netlify, seasons, badges, error table): [SETUP.md](SETUP.md).

## Routes

| Route          | What                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`            | season hero (countdown, my points, rank, streak), the gate (Connect → Sign in ADR-036 → Link X → join), daily check-in, quest grid by group with GO and Verify |
| `/leaderboard` | top 100 of the active season and my place                                                                                                                      |
| `/referrals`   | my link (`?ref=CODE`), the qualification rules and invitees with their on-chain progress                                                                       |
| `/badges`      | season badges: criteria, Claim, mint status and the Scan link                                                                                                  |

`?ref=CODE` is kept in localStorage until the visitor joins and is bound once, when the profile is
created. `?x=` (the API's X linking result, 02 §6) is shown in the gate. Both are removed from the URL.

Functions (all under `/api`, 02 §3.2): `GET /state`, `POST /profile`, `POST /quests/:id/open`,
`POST /quests/:id/verify`, `POST /daily`, `GET /leaderboard`, `GET /referrals`, `GET /badges`,
`POST /badges/:id/claim`, `GET /badges/:id/image.svg|meta.json|<n>.json`, `GET /health`. A scheduled
function (`netlify/functions/cron.ts`, every minute) finishes queued badge mints and prunes rate limits.

## Run

```bash
pnpm i
pnpm dev:stack                                   # localnet: degend + postgres + redis + indexer + API
cp apps/quests/.env.example apps/quests/.env     # fill it: see "Env" below
pnpm --filter @degen/quests db:migrate           # apply supabase/migrations/*.sql
pnpm --filter @degen/quests season:start --id s1 # make Season 1 live from now
pnpm --filter @degen/quests badges:create        # optional: soulbound badge collections
pnpm --filter @degen/quests dev                  # http://localhost:3010 (open localhost, not 127.0.0.1)
```

`pnpm dev` runs Vite with the functions in the same process (`tools/dev.ts`): `/api/*` goes to the
same router the Netlify Function uses, `/v1` is proxied to the local indexer API, so the session
cookie is first-party for both. A timer drains queued badge mints like the scheduled function does.
No Netlify CLI is needed. `pnpm --filter @degen/quests preview` serves the built `dist/` the same way.

X linking needs the X app keys in the API (`services/api/SETUP.md`). Without them the gate's Link X
answers `not_configured`; the e2e suite writes the link row itself (see Tests).

## Env

Server-only; nothing here is a `VITE_` variable. Copy `.env.example` to `.env` for local runs; on
Netlify set them in the site's environment (SETUP.md §3).

| Variable                | Required       | What                                                                               |
| ----------------------- | -------------- | ---------------------------------------------------------------------------------- |
| `DEGEN_ENV`             | yes on Netlify | `local`, `devnet` or `testnet` (`@degen/config`); dev defaults to `local`          |
| `SUPABASE_DB_URL`       | yes            | Postgres connection string (Supabase transaction pooler in production)             |
| `SESSION_SECRET`        | yes            | the API's `SESSION_SECRET`: verifies the `degen_session` cookie (02 §6)            |
| `INTERNAL_TOKEN`        | yes            | the API's `INTERNAL_TOKEN` for `/v1/internal/*` (02 §12.1)                         |
| `INDEXER_URL`           | no             | origin of the API that serves `/v1/internal/*`; default `ENDPOINTS[DEGEN_ENV].api` |
| `BADGE_MINTER_MNEMONIC` | for badges     | creator key of the badge collections; holds gas only                               |
| `RPC_URL`, `REST_URL`   | no             | chain endpoints for the minter; default from `@degen/config`                       |
| `ALLOWED_ORIGINS`       | no             | extra origins for unsafe requests besides `https://*.{DOMAIN}` and localhost       |

A missing required variable makes the routes answer 503 `NOT_CONFIGURED` naming it; `GET /api/health`
lists them all.

## How it works

- **The browser sends intent only.** Every check (on-chain through the indexer, X data, timers, post
  links, referral qualification, badge criteria) and every amount is decided by the functions and
  the SQL functions in `supabase/migrations/0002_functions.sql`.
- **Ledger.** Points are rows in `ledger` with unique idempotency keys; `balances` is derived. A double
  click, a retry or two parallel requests credit once. `pnpm --filter @degen/quests admin recalc`
  rebuilds balances from the ledger.
- **Anti-sybil.** X account age and followers gate referrals; an address funded by a wallet that funded
  more than `sybil_max_funded` addresses (faucet addresses and an allowlist excepted) is held for a
  manual review: its on-chain quests wait and it is off the board (`admin flagged`, `admin review`).
  Rate limits per address and per IP hash live in the database. Minimum trade size and the
  indexer's own-token rule keep wash trades out.
- **Badges.** Each badge is an x/nftlaunch collection with `transferable=false` and `admin_mint=true`
  (`badges:create`). A claim writes one `badge_claims` row and the function mints with `MsgAdminMint`
  (memo `degen:app=quests;v=1`) in batches; a lease row keeps one minter at a time. The chain rejects
  any transfer of a badge (`nftlaunch` code 19).
- **Links.** GO opens the target app through its canonical link with `?ref=quests` (02 §8). Quests whose
  link is still a placeholder in `chain.json` (`brand.x`, `brand.telegram`) or whose post id is not set
  are hidden.
- **User text** (X handles, quest and badge texts) goes through `cleanText`; badge art escapes XML.

## Tests

```bash
pnpm --filter @degen/quests test         # helpers, functions router, SQL and UI (61 tests)
pnpm --filter @degen/quests typecheck
pnpm --filter @degen/quests e2e          # localnet e2e (needs `pnpm dev:stack`, see below)
```

The SQL and functions suites need a Postgres: `TEST_DATABASE_URL=postgres://…/degen_test` (they use
`<db>_quests`); without it they are skipped locally, and CI sets it.

The e2e suite (`e2e/quests.spec.ts`) runs against a live localnet: sign-in → link X → faucet → deploy a
coin → Verify → points → an invitee joins through the referral link and completes 5 on-chain quests
(coin, graduation, primary name, stake, NFT mint) → the inviter qualifies → badge claim → the NFT is in
the wallet and a `MsgSend` of it fails with `nftlaunch` 19. It needs the API's `SESSION_SECRET` and
`INTERNAL_TOKEN` in the env or in `services/api/.env`, a Postgres for `degen_quests_e2e`
(`QUESTS_E2E_DB_URL`) and the indexer database for the X mock (`E2E_INDEXER_DB_URL`). **MOCK:** X OAuth
is simulated by writing the `x_links` row the API's callback writes. Keys are TEST ONLY: random
wallets funded by the faucet genesis key; the browser signs through the e2e build's in-memory
signer (`src/e2e-signer.ts`), which production builds do not contain.

## What to check by hand

1. With real X keys in the API: Link X from the gate on devnet, then check the profile shows the handle.
2. On a phone (X in-app browser): the gate, a timer quest (GO → back → Claim after the wait), the
   referral link copy and "Post on X".
3. A quote quest with a real post URL of the linked account; the same URL again → "That post was
   already used."
4. Two quick Verify taps on one quest → one ledger row.
5. A badge claim on devnet: the NFT shows in the wallet with its art, and a send from the wallet fails.
6. `GET /api/health` on the Netlify deploy lists nothing missing.
