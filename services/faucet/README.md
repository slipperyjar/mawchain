# @degen/service-faucet — Faucet service

Block **P09**. Hands out test DEGEN to people, not farms: an ADR-036 session of the API, a linked X account of a
minimum age, Cloudflare Turnstile and rolling limits per X account, address, IP and hour, all taken in one Postgres
transaction. Claims queue up and go out every 3 s as one `MsgMultiSend` (up to 50 recipients) from the hot wallet.
Port 8090, metrics on 9466. Contract: `docs/knowledge/02-interfaces.md` §3.1 (API), §12.1 (internal meta), §12.2
(metrics). Testnet: test DEGEN has no value.

The faucet app (`apps/faucet`) talks to it only through `DegenFaucet` from `@degen/sdk/faucet`, on its own origin
under `/api` (Netlify proxies `faucet.{DOMAIN}/api/*` here; Vite does the same in development).

## Run

```bash
# localnet node + indexer + API first (pnpm dev:stack, or services/api/README.md), then:
export DATABASE_URL=postgres://degen:degen@localhost:55432/degen
export SESSION_SECRET=<the API's value> FAUCET_MOCK_X=1
export FAUCET_MNEMONIC="$(sed -n 's/^MNEMONIC_FAUCET="\(.*\)"$/\1/p' chain/scripts/genesis/test-mnemonics.env)"   # TEST ONLY key
pnpm --filter @degen/service-faucet dev           # → http://localhost:8090/api/status
# or in docker next to the indexer and API:
docker compose -f docker-compose.services.yml up -d --build faucet
```

`curl localhost:8090/healthz` shows `missingEnv` (names only), `db`, `rpc` and the sender role (`leader`,
`standby`, `off`). Without a secret the service still starts and claims answer 503 `NOT_CONFIGURED` naming it.
Server setup (hot key, Turnstile, top-ups, Ansible, error table): [`SETUP.md`](SETUP.md).

| Script                                         | What                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm --filter @degen/service-faucet test`     | unit + integration tests (Postgres races, the sender against a fake chain)   |
| `pnpm --filter @degen/service-faucet test:e2e` | live: session → mocked X → claim → the balance grew (localnet, see SETUP §7) |
| `pnpm --filter @degen/service-faucet build`    | esbuild bundle `dist/main.js`                                                |

Integration tests need `TEST_DATABASE_URL` and `TEST_REDIS_URL` (CI sets them); they use the database
`<name>_faucet` next to the API suites.

## Routes

| Method and path      | Response               | Notes                                                                 |
| -------------------- | ---------------------- | --------------------------------------------------------------------- |
| `POST /api/claim`    | 202 `FaucetClaim`      | `{address, turnstileToken}`; session of `address`, X, captcha, limits |
| `GET /api/claim/:id` | `FaucetClaim`          | `queued → sent (txHash) → confirmed (height) \| failed (error)`       |
| `GET /api/status`    | `FaucetStatus`         | public: balance (whole DEGEN), queue, limits, `enabled`               |
| `GET /api/me`        | `FaucetEligibility`    | what a claim of this session would pay and every reason it would not  |
| `GET /healthz`       | 200 / 503              | `{missingEnv, db, rpc, sender}`                                       |
| `GET :9466/metrics`  | Prometheus text format | `degen_faucet_*` (02 §12.2)                                           |

Every response is `cache-control: no-store`. `POST` needs `content-type: application/json` and an allowed `Origin`
(CSRF, 02 §1.8).

## How a claim works

1. **Checks** (cheap first): body and address (a 20-byte account, not a module account, not the faucet), session
   cookie `degen_session` of that address (signed by `SESSION_SECRET`, not revoked in Redis), linked X account
   (`GET /internal/address/:addr/meta` of the API) at least `FAUCET_MIN_X_AGE_DAYS` old, faucet not paused and not
   dry, a read-only look at the limits, then Turnstile `siteverify` (the token is single-use, so it goes last).
2. **Limits**, one transaction (`faucet.limits`, primary key `(kind, key)`): `x` and `address` once per
   `FAUCET_COOLDOWN_H`, `ip` `FAUCET_IP_PER_DAY` times per 24 h, `global` `FAUCET_GLOBAL_PER_HOUR` per hour. Each
   slot is a conditional upsert that only passes while its window has room; the row lock makes parallel claims of
   one X account give exactly one success. The claim row is inserted in the same transaction.
3. **Amount**: `FAUCET_AMOUNT`, × `FAUCET_BONUS_MULTIPLIER` when the address has a live primary name or has signed
   a tx itself. Decided here; the client only states the intent.
4. **Delivery**: one sender holds a Postgres advisory lock (a second replica stays on standby). Every
   `FAUCET_BATCH_INTERVAL_MS` it takes up to `FAUCET_BATCH_SIZE` queued claims, signs one `MsgMultiSend` with the
   SDK `TxManager` (local sequence, memo `degen:app=faucet;v=1`) and records the hash before it is known whether the
   broadcast landed. Confirmation polls the chain; a tx that never lands is re-queued, a batch rejected by `CheckTx`
   is retried claim by claim (`solo`), a claim that finally fails gives its X and address slots back.

## Env

All values are optional except `DATABASE_URL`; empty means the default. Template: [`.env.example`](.env.example).

| Variable                   | Default                     | Meaning                                                              |
| -------------------------- | --------------------------- | -------------------------------------------------------------------- |
| `DATABASE_URL`             | required                    | Postgres shared with the indexer; the service owns schema `faucet`   |
| `DEGEN_ENV`                | `local`                     | `local`, `devnet` or `testnet`: chain ID, denom and endpoints        |
| `RPC_URL`, `REST_URL`      | `@degen/config` endpoints   | node used for balance, broadcast and confirmation                    |
| `API_URL`                  | `@degen/config` API         | indexer API origin (internal meta, names)                            |
| `PORT`, `HOST`             | `8090`, `0.0.0.0`           | HTTP                                                                 |
| `METRICS_PORT`             | `9466`                      | Prometheus `/metrics`                                                |
| `ALLOWED_ORIGINS`          | 02 §1.8 list of `DEGEN_ENV` | extra origins allowed to `POST`                                      |
| `TRUST_PROXY`              | `0` local, `1` elsewhere    | proxy hops in front (`X-Forwarded-For`), `2` behind Netlify + nginx  |
| `FAUCET_MNEMONIC`          | secret                      | hot wallet; testnet only                                             |
| `SESSION_SECRET`           | secret                      | the API's value: verifies `degen_session`                            |
| `INTERNAL_TOKEN`           | secret                      | the API's value: `GET /internal/address/:addr/meta`                  |
| `TURNSTILE_SECRET`         | secret                      | Turnstile `siteverify`; required outside localnet                    |
| `TURNSTILE_SITE_KEY`       | public                      | given to the app through `/api/status`; set together with the secret |
| `REDIS_URL`                | off                         | the API's Redis: sessions revoked by logout stop working here too    |
| `FAUCET_AMOUNT`            | `1000`                      | base payout in DEGEN (decimals allowed, stored as udegen)            |
| `FAUCET_BONUS_MULTIPLIER`  | `2`                         | for a primary name or own on-chain activity                          |
| `FAUCET_COOLDOWN_H`        | `24`                        | per X account and per address, rolling                               |
| `FAUCET_IP_PER_DAY`        | `3`                         | per client IP, rolling 24 h                                          |
| `FAUCET_GLOBAL_PER_HOUR`   | `600`                       | all claims, rolling hour                                             |
| `FAUCET_MIN_X_AGE_DAYS`    | `30`                        | minimum X account age                                                |
| `FAUCET_REQUIRE_X`         | `1`                         | `0` drops the X requirement (and its cooldown)                       |
| `FAUCET_BATCH_INTERVAL_MS` | `3000`                      | batch period                                                         |
| `FAUCET_BATCH_SIZE`        | `50`                        | recipients per `MsgMultiSend` (max 50)                               |
| `FAUCET_LOW_BALANCE`       | `100000`                    | DEGEN; below it `degen_faucet_balance_low` = 1 (alert)               |
| `FAUCET_QUEUE_ALERT`       | `500`                       | documented threshold of `DegenFaucetQueueBacklog`                    |
| `FAUCET_PAUSED`            | `0`                         | `1` refuses new claims (503 `PAUSED`); the queue still drains        |
| `FAUCET_MOCK_X`            | `0`                         | localnet only: every session counts as linked to an old X account    |
| `LOG_LEVEL`                | `info`                      | pino level                                                           |

## Security

- `FAUCET_MNEMONIC` is the only private key on a server in this repository besides validators, and it is a
  testnet hot key holding a bounded top-up (SETUP §2). It never leaves the server env and is never logged.
- The amount, the bonus and every limit are decided here; the request carries only the address and the captcha
  token. Amounts are `bigint` udegen end to end (`numeric(78,0)` in Postgres).
- The client IP comes from `X-Forwarded-For` only through `TRUST_PROXY` hops, so it cannot be spoofed past the
  configured proxies.
- Errors never echo secrets; `/healthz` and logs name missing variables only.
