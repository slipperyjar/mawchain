# Faucet (P09): manual setup

What a person has to do by hand to run the faucet on devnet or testnet: the hot key and its top-ups, Cloudflare
Turnstile, the env, the servers and the Netlify proxy of the faucet app. Localnet needs none of it (§7). Testnet only:
test DEGEN has no value and the faucet key is a hot key by design.

Order: §1 → §2 → §3 → §4 → §5 → §6. §8 maps every error a user or an operator sees to its cause.

---

## 1. What you need

- The API (P06) running on the same network with `SESSION_SECRET`, `INTERNAL_TOKEN` and X linking configured
  (`services/api/SETUP.md` §2, §4). The faucet uses the **same** `SESSION_SECRET` and `INTERNAL_TOKEN` values.
- The `faucet` genesis account of `chain/scripts/genesis/allocations.json` (30% of the supply) and its mnemonic,
  kept offline by the operator (`infra/ansible/inventory/<net>/group_vars/all/env.yml` lists its address only).
- A Cloudflare account (free plan) for Turnstile.
- The services host of the Ansible inventory (`services_postgres=true` host, `services/api/SETUP.md` §5).

---

## 2. The hot key and top-ups

The genesis `faucet` account is the **reserve**. The service runs with a separate **hot** key that holds only a
bounded top-up, so a leaked server costs one top-up, not the reserve.

1. Create the hot key on an offline machine (or any trusted laptop) and write the 24 words down:
   ```bash
   degend keys add faucet-hot --keyring-backend file
   degend keys show faucet-hot -a --keyring-backend file        # maw1… (the hot address)
   ```
2. Top it up from the reserve. One top-up of **1,000,000 DEGEN** pays 1,000 claims at the default amount (500 with
   the ×2 bonus); size it to a few days of traffic:
   ```bash
   degend tx bank send faucet <hot address> 1000000000000udegen \
     --chain-id <chain id of chain.json> --node https://rpc.<DOMAIN>:443 \
     --gas auto --gas-adjustment 1.4 --fees <fee>udegen --keyring-backend file
   ```
   Amounts on the command line are base units (`udegen`, 6 decimals): 1,000,000 DEGEN = `1000000000000udegen`.
3. Put the mnemonic into the vault as `FAUCET_MNEMONIC` (§5). It never goes into the repository, a ticket or a chat.
   A mnemonic that was pasted anywhere else must be rotated: create a new hot key, move the balance, update the vault.
4. **Refill** when the `DegenFaucetBalanceLow` alert fires (balance below `FAUCET_LOW_BALANCE`, 100,000 DEGEN by
   default): repeat step 2. The faucet keeps accepting claims until the balance cannot cover one bonus-size claim
   plus a fee reserve; then new claims answer 503 `DRY` and queued claims wait (nothing is dropped).
   `GET /api/status` shows `balance` and `dry`.
5. **Pause** without a deploy: set `FAUCET_PAUSED=1` and restart the container. New claims answer 503 `PAUSED`, the
   queue still drains.

The hot key needs no fee grant: it pays its own fees from the same balance (the dry check keeps a fee reserve).

---

## 3. Cloudflare Turnstile (**UNVERIFIED** against the live dashboard)

1. Cloudflare dashboard → **Turnstile** → **Add widget**.
2. Name `degen-faucet-<net>`, hostnames `faucet.<DOMAIN>` (add `localhost` only for a dev widget), mode
   **Managed**, pre-clearance off.
3. Copy the **Site Key** → `TURNSTILE_SITE_KEY` and the **Secret Key** → `TURNSTILE_SECRET`. Both go to the faucet
   service env; the app reads the site key from `GET /api/status`, so no build variable is needed.
4. The two are set together or not at all: outside localnet a missing secret answers 503 `NOT_CONFIGURED`.

The service calls `https://challenges.cloudflare.com/turnstile/v0/siteverify` with the client IP. A token is
single-use and expires after 300 s; the app fetches a new one after every refusal.

---

## 4. Env

Every variable with its default: [`README.md`](README.md#env); template: [`.env.example`](.env.example). For a server:

| Variable                                 | Value                                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------- |
| `DEGEN_ENV`                              | `devnet` or `testnet`                                                       |
| `DATABASE_URL`                           | the services Postgres (same database as the indexer; schema `faucet`)       |
| `REDIS_URL`                              | the API's Redis, so a logout also ends the session here                     |
| `API_URL`                                | `http://api:8080` on the same host (the internal API is IP-allowlisted)     |
| `SESSION_SECRET`, `INTERNAL_TOKEN`       | the API's values                                                            |
| `FAUCET_MNEMONIC`                        | the hot key of §2                                                           |
| `TURNSTILE_SECRET`, `TURNSTILE_SITE_KEY` | §3                                                                          |
| `TRUST_PROXY`                            | `2`: Netlify's proxy and nginx sit in front, the client IP is two hops back |

Tune limits without a code change: `FAUCET_AMOUNT`, `FAUCET_COOLDOWN_H`, `FAUCET_IP_PER_DAY`,
`FAUCET_GLOBAL_PER_HOUR`, `FAUCET_MIN_X_AGE_DAYS`. A malformed value stops the service at start with the variable
name: a typo never silently opens the faucet.

The internal API accepts private source addresses when the API's `INTERNAL_ALLOWED_IPS` is empty, which covers a
faucet on the same compose network. When that list is set, add the faucet container's address or the compose subnet
(CIDR). A refused call answers 403 "internal API: source address is not allowed".

`TRUST_PROXY=2` assumes Netlify appends the client IP to `X-Forwarded-For` and nginx appends Netlify's: **UNVERIFIED**
until the first deploy. Check it after a test claim: `select ip from faucet.claims order by created_at desc limit 1`
must show your public IP, not a Netlify or docker address.

---

## 5. Servers: Ansible role `services` (P04)

`release.yml` publishes `ghcr.io/<owner>/degen-faucet:vX.Y.Z` on a `vX.Y.Z` tag (**UNVERIFIED** until the first tag).
Add the app to the services host, e.g. `infra/ansible/inventory/devnet/host_vars/services-1.yml`, next to the
indexer and the API:

```yaml
services_apps:
  # … indexer, api (services/api/SETUP.md §5)
  - name: faucet
    image: ghcr.io/slipperyjar/degen-faucet:v0.1.0
    port: 8090
    metrics_port: 9466
    job: faucet
    env:
      DEGEN_ENV: devnet
      API_URL: http://api:8080
      TRUST_PROXY: '2' # Netlify proxy + nginx
      LOG_LEVEL: info
    vault_env: faucet
    vhost: { host: 'faucet-api.{{ degen_net.base_domain }}' }
```

Secrets in `vault.yml` (`ansible-vault edit inventory/devnet/group_vars/all/vault.yml`):

```yaml
vault_services_env:
  faucet:
    DATABASE_URL: postgres://degen:<vault_postgres_password>@postgres:5432/degen
    REDIS_URL: redis://redis:6379
    SESSION_SECRET: <the api value>
    INTERNAL_TOKEN: <the api value>
    FAUCET_MNEMONIC: <24 words of the hot key>
    TURNSTILE_SECRET: <…>
    TURNSTILE_SITE_KEY: <…>
```

Create the DNS A record `faucet-api.<DOMAIN>` → the services host, then `./deploy.sh devnet --limit
services,monitoring`. The role writes the vhost with TLS, the metrics path `/faucet/metrics` on port 9102, and
Prometheus picks up the `faucet` job: `DegenFaucetBalanceLow`, `DegenFaucetQueueBacklog`, `DegenFaucetSendErrors`
and `DegenServiceDown` start working on their own.

- Run **one** faucet per network. A second replica is safe (a Postgres advisory lock keeps one sender, the other
  waits on standby and serves HTTP), but it adds nothing.
- Migrations (`services/faucet/migrations`) run on start under an advisory lock; they only touch schema `faucet`.

Without Ansible: `docker compose -f docker-compose.services.yml up -d --build faucet` with
`services/faucet/.env` filled in.

---

## 6. The faucet app on Netlify

The app calls `/api/*` on its own origin so the `degen_session` cookie (`Domain=.<DOMAIN>`) reaches the service.

1. New site from the repository, base directory `apps/faucet` (its `netlify.toml` sets the build).
2. Site env: `DEGEN_ENV=devnet` (or `testnet`) and `FAUCET_SERVICE_URL=https://faucet-api.<DOMAIN>` (a bare https
   origin). The build (`apps/faucet/tools/redirects.ts`) writes `dist/_redirects` with
   `/api/*  ${FAUCET_SERVICE_URL}/api/:splat  200` plus the SPA fallback, and fails on Netlify (`NETLIFY=true`) if the
   variable is missing or is not a bare https origin. CI builds without it skip the file.
3. Custom domain `faucet.<DOMAIN>`.
4. Check: `curl -s https://faucet.<DOMAIN>/api/status` returns JSON with `enabled`. Cookie forwarding through the
   Netlify proxy is **UNVERIFIED** until the first deploy: sign in on the page and check that `GET /api/me` shows the
   address.

---

## 7. Localnet

```bash
make -C chain localnet                                        # node, funds the TEST ONLY faucet key
pnpm dev:stack                                                # or indexer + api from source (services/api/README.md)
DATABASE_URL=… SESSION_SECRET=<api value> FAUCET_MOCK_X=1 \
FAUCET_MNEMONIC="$(sed -n 's/^MNEMONIC_FAUCET="\(.*\)"$/\1/p' chain/scripts/genesis/test-mnemonics.env)" \
  pnpm --filter @degen/service-faucet dev
pnpm --filter @degen/faucet dev                               # http://localhost:3009, proxies /api and /v1
```

- `FAUCET_MOCK_X=1` simulates a year-old X account for every session (the service refuses it outside localnet).
- Without `TURNSTILE_SECRET` the captcha is off on localnet; Cloudflare's test keys also work
  (`1x0000000000000000000000000000000AA` secret, `1x00000000000000000000AA` site key: always pass).
- Open the app on `http://localhost:3009`, not `127.0.0.1`: the dev proxy keeps the API and the faucet on the app's
  origin so the session cookie is first-party.
- e2e: `DEGEN_E2E=1 FAUCET_URL=http://localhost:8090 API_URL=http://localhost:8080 pnpm --filter
@degen/service-faucet test:e2e` (a fresh key per run signs in through the real API, claims, checks that the balance grew by exactly the payout
  and that a second claim gets `COOLDOWN`). Start the service with `FAUCET_MOCK_X=1` and, for repeated runs from one
  machine, a higher `FAUCET_IP_PER_DAY`.

---

## 8. Error → cause

| What you see                                                   | Cause                                                                                                                                                  | Fix                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| 503 `NOT_CONFIGURED` "missing FAUCET_MNEMONIC, …"              | a secret is not in the env                                                                                                                             | §4, §5; `/healthz` lists the names                                  |
| 503 `DRY` "Faucet is dry — try later"                          | the hot balance cannot cover one bonus-size claim plus the fee reserve                                                                                 | top up (§2.4)                                                       |
| 503 `PAUSED`                                                   | `FAUCET_PAUSED=1`                                                                                                                                      | unset it and restart                                                |
| 401 `NO_SESSION` right after signing in                        | `SESSION_SECRET` differs from the API's, the cookie does not reach the service (proxy, wrong host `127.0.0.1` on localnet), or the session was revoked | same secret on both; open `localhost:3009`; check §6.4              |
| 403 `SESSION_MISMATCH`                                         | signed in with another address than the one in the form                                                                                                | sign in with that address                                           |
| 403 `X_NOT_LINKED` although X is linked                        | `INTERNAL_TOKEN` missing, or the internal API refuses this IP (faucet log: `internal meta answered HTTP 403`)                                          | same token; add the IP to `INTERNAL_ALLOWED_IPS`                    |
| 403 `X_TOO_NEW` "X account too new"                            | the X account is younger than `FAUCET_MIN_X_AGE_DAYS`, or its age is unknown                                                                           | wait; or relink X so the API stores `created_at`                    |
| 403 `CAPTCHA_FAILED`                                           | expired or reused Turnstile token, wrong secret, or hostname not in the widget                                                                         | §3; the app refreshes the token                                     |
| 403 `FORBIDDEN` "origin not allowed"                           | `POST` from an origin outside 02 §1.8                                                                                                                  | use the app; add the origin to `ALLOWED_ORIGINS` for a staging host |
| 429 `COOLDOWN` with a timer                                    | this X account or address claimed within `FAUCET_COOLDOWN_H`                                                                                           | wait until `retryAt`                                                |
| 429 `IP_LIMIT`                                                 | `FAUCET_IP_PER_DAY` claims from one IP in 24 h; behind a proxy with a wrong `TRUST_PROXY` every user shares one IP                                     | set `TRUST_PROXY` to the real hop count (§4)                        |
| 429 `GLOBAL_LIMIT`                                             | `FAUCET_GLOBAL_PER_HOUR` reached                                                                                                                       | raise it if the hot balance allows                                  |
| claim stays `queued`                                           | no sender: `/healthz` `sender: off` (no mnemonic) or `standby` on every replica                                                                        | check the env; restart                                              |
| "account sequence mismatch" in the log                         | the hot key signed a tx elsewhere; `TxManager` re-reads the account and retries once                                                                   | never use the hot key outside the service                           |
| `DegenFaucetSendErrors`                                        | broadcast or confirmation failed (node down, out of gas, fees)                                                                                         | node health; `docker compose logs faucet`                           |
| `DegenFaucetQueueBacklog`                                      | > 500 queued claims for 5 min: sender stuck, dry, or a traffic spike                                                                                   | `/healthz`, balance, then raise `FAUCET_BATCH_SIZE` up to 50        |
| service exits at start "FAUCET_MOCK_X is a localnet test flag" | the mock flag on devnet or testnet                                                                                                                     | remove it                                                           |
| service exits at start "<VAR> must be …"                       | a malformed limit or amount                                                                                                                            | fix the value                                                       |

---

## 9. Manual checks

- `curl https://faucet.<DOMAIN>/api/status` → `enabled: true`, `turnstileSiteKey` set, balance plausible.
- Claim from a fresh wallet with an X account older than 30 days: `queued → sent → confirmed` within ~10 s, the
  Scan link opens the tx, the wallet shows +1,000 DEGEN (+2,000 with a primary name or own activity).
- A second claim from the same X account with another wallet → 429 `COOLDOWN` with the right timer.
- An X account younger than 30 days → "X account too new".
- Stop the node for a minute: `DegenFaucetSendErrors` fires, claims stay queued and confirm after the node is back.
- Drain the hot key below the threshold on devnet: `DegenFaucetBalanceLow` within 5 min, then 503 `DRY`.
