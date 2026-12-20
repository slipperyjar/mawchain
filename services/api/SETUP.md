# Indexer and API (P06): manual setup

Everything that code cannot do for you: media storage, the X app, secrets, deployment to the `services` servers,
migrations and a table of common errors. The services themselves are described in [`README.md`](README.md) and
[`../indexer/README.md`](../indexer/README.md). Testnet: tokens have no value, and there is no mainnet-grade
security promise.

**UNVERIFIED** marks a step that was not checked against the live external service (X, Cloudflare R2, GHCR, real
servers). The code behind these steps is covered by tests with fakes, but the clicks in third-party consoles may have
changed.

---

## 1. What you need

| What                                        | Why                            | Where                                                                     |
| ------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| Postgres 16                                 | indexer data                   | on a `services` host with `services_postgres=true` (P04 role) or your own |
| Redis 7                                     | cache, WS pub/sub, channel seq | same host, `services_redis=true`; no persistence needed                   |
| A node with RPC (26657) and REST (1317)     | block source                   | the P04 RPC nodes or your own                                             |
| Domain `api.{DOMAIN}`                       | REST and WS                    | nginx vhost of the `services` role                                        |
| Domain `media.{DOMAIN}` and an R2/S3 bucket | token images, avatars, banners | §3                                                                        |
| An app in the X Developer Portal            | linking X to an address        | §4                                                                        |

`{DOMAIN}`, the chain ID and the default endpoints come from `packages/config/chain.json` (`pnpm codegen`). For
devnet these are `devnet.degen.example` and `api.devnet.degen.example`: placeholders until the freeze list
(04-roadmap §4).

---

## 2. Secrets

```bash
openssl rand -hex 32    # SESSION_SECRET (at least 32 characters)
openssl rand -hex 32    # INTERNAL_TOKEN (at least 24 characters); the faucet (P09) and quests (P17) get the same token
```

- Secrets live only in the server env: in Ansible that is `vault_services_env` (§5). Never in `VITE_` variables or in
  `.env.example`.
- Changing `SESSION_SECRET` signs everyone out. That is a normal rotation: users sign in again.
- Changing `INTERNAL_TOKEN` means updating the faucet and quests env at the same time.
- Rotate any key that ended up in a chat, ticket or log right away.
- `MODERATORS` is a comma-separated list of `maw1…` addresses. A moderator signs in normally (wallet signature) and
  gets `/v1/admin/*`.

---

## 3. Media: Cloudflare R2 (or any S3)

The API stores a file in the bucket under the key `media/{sha256}.webp` and publishes it as
`https://media.{DOMAIN}/{sha256}.webp` (02 §7). So the CDN must rewrite the path `/{file}` → `/media/{file}`.

### 3.1 R2: **UNVERIFIED**

1. Cloudflare → **R2 Object Storage** → **Create bucket**, e.g. `degen-media`. Location: Automatic.
2. Bucket → **Settings** → **Custom Domains** → **Connect Domain** → `media.{DOMAIN}`. The domain must be in the same
   Cloudflare account. Do not enable the public `r2.dev` URL.
3. Path rewrite: zone `{DOMAIN}` → **Rules** → **Transform Rules** → **URL Rewrite Rules** → **Create rule**:
   - When: `http.host eq "media.{DOMAIN}"`;
   - Path → **Rewrite to** → **Dynamic** → `concat("/media", http.request.uri.path)`;
   - Query → Preserve.
4. Cache: files are immutable and the API sets `Cache-Control: public, max-age=31536000, immutable`. A cache rule
   **Eligible for cache** for `media.{DOMAIN}` is enough.
5. R2 → **Manage R2 API Tokens** → **Create API token**: permission **Object Read & Write**, bucket `degen-media` only.
   Save the **Access Key ID** and **Secret Access Key**: they are shown once.
6. API env:
   ```
   S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
   S3_BUCKET=degen-media
   S3_ACCESS_KEY=<Access Key ID>
   S3_SECRET_KEY=<Secret Access Key>
   S3_REGION=auto
   MEDIA_BASE_URL=https://media.{DOMAIN}
   ```
7. Check: sign in on a site, upload an image (`POST /v1/media`), open the `url` from the response. It must return a
   webp with `cache-control: …immutable`.

### 3.2 Other S3 (AWS S3 + CloudFront, MinIO)

- The client uses path-style addressing (`forcePathStyle`), so MinIO and any S3-compatible endpoint work.
- CloudFront: origin = the bucket, **Origin path** `/media`. That is the same path rewrite. Keep the bucket private and
  use OAC.
- All four `S3_*` variables are required. If any is missing, media is off (503); on localnet uploads go to `MEDIA_DIR`
  and the API serves them itself at `/media/{sha256}.webp`.

### 3.3 Orphans

An hourly API cron deletes a file that nothing referenced within 24 hours (no on-chain token, collection, profile,
banner or comment): first the DB row, then the object. To keep files, apps write exactly the `url` and `sha256` from
the upload response to the chain.

---

## 4. X linking: X Developer Portal (**UNVERIFIED**)

Checked only against a fake X in the integration tests. The `02-x-login-reference.md` reference from the sites project
is not in the repository, so the implementation follows the public X documentation (OAuth 2.0 Authorization Code +
PKCE).

1. https://developer.x.com → **Developer Portal** → **Projects & Apps** → create a Project and an App inside it.
2. App → **User authentication settings** → **Set up**:
   - **App permissions**: Read;
   - **Type of App**: Web App, Automated App or Bot (confidential client: you get a Client Secret);
   - **Callback URI / Redirect URL**, character for character:
     ```
     https://api.{DOMAIN}/v1/auth/x/callback
     ```
     For devnet: `https://api.devnet.degen.example/v1/auth/x/callback`. The rule is `{API_PUBLIC_URL}/v1/auth/x/callback`:
     `https`, no trailing slash, no port, no query. If `API_PUBLIC_URL` is overridden in env, the portal callback must
     match it.
   - **Website URL**: `https://{DOMAIN}`.
3. **Keys and tokens** → **OAuth 2.0 Client ID and Client Secret** → copy both. These are not the API Key/Secret of
   the OAuth 1.0a section.
4. API env: `X_CLIENT_ID`, `X_CLIENT_SECRET`, `API_PUBLIC_URL=https://api.{DOMAIN}`, `SITE_URL=https://{DOMAIN}`.
5. For a local check add a second callback `http://localhost:8080/v1/auth/x/callback` in the portal. Whether X accepts
   `http://localhost` for your app type is **UNVERIFIED**. If it does not, test on devnet.

How it works:

- scopes `users.read tweet.read`;
- after the callback the server reads `users/me` (handle, ID, creation date, followers) and revokes the token at once;
  X tokens are never stored;
- one X account links to one address only;
- the result goes back to the page where the user started, with `?x=linked` or `?x=error&reason=…` (codes in §8).

Without `X_CLIENT_SECRET` the client is treated as public (PKCE only). That works too if the portal app type is
Native App.

---

## 5. Servers: Ansible role `services` (P04)

`release.yml` publishes the images on a `vX.Y.Z` tag: `ghcr.io/<owner>/degen-indexer:vX.Y.Z` and
`ghcr.io/<owner>/degen-api:vX.Y.Z` (linux/amd64). The first publish is **UNVERIFIED** (no tag yet). Private packages
need `vault_ghcr_token` with `read:packages`.

Example for the data host `services-1` (`services_postgres=true services_redis=true` in `hosts.ini`), file
`infra/ansible/inventory/devnet/host_vars/services-1.yml`:

```yaml
services_apps:
  - name: indexer
    image: ghcr.io/slipperyjar/degen-indexer:v0.1.0
    metrics_port: 9464
    job: indexer
    env: { DEGEN_ENV: devnet, LOG_LEVEL: info }
    vault_env: indexer
  - name: api
    image: ghcr.io/slipperyjar/degen-api:v0.1.0
    port: 8080
    metrics_port: 9465
    job: api
    env:
      DEGEN_ENV: devnet
      TRUST_PROXY: '1' # nginx on this host; '2' when a CDN sits in front of nginx
      LOG_LEVEL: info
    vault_env: api
    vhost: { host: '{{ degen_net.api_host }}', websocket: true }
```

Secrets go to `vault.yml` (`ansible-vault edit inventory/devnet/group_vars/all/vault.yml`):

```yaml
vault_services_env:
  indexer:
    DATABASE_URL: postgres://degen:<vault_postgres_password>@postgres:5432/degen
    REDIS_URL: redis://redis:6379
  api:
    DATABASE_URL: postgres://degen:<vault_postgres_password>@postgres:5432/degen
    REDIS_URL: redis://redis:6379
    SESSION_SECRET: <openssl rand -hex 32>
    INTERNAL_TOKEN: <openssl rand -hex 32>
    INTERNAL_ALLOWED_IPS: <faucet and quests server IPs, comma-separated>
    # moderation (POST /v1/internal/hidden): leave unset = private networks only (P19)
    # INTERNAL_ADMIN_ALLOWED_IPS: <operator VPN CIDR>
    X_CLIENT_ID: <…>
    X_CLIENT_SECRET: <…>
    S3_ENDPOINT: https://<ACCOUNT_ID>.r2.cloudflarestorage.com
    S3_BUCKET: degen-media
    S3_ACCESS_KEY: <…>
    S3_SECRET_KEY: <…>
    MODERATORS: maw1…,maw1…
```

Then run `./deploy.sh devnet --limit services,monitoring` (or a full `./deploy.sh devnet`). Monitoring is in the limit
because Prometheus takes the new jobs from `services_apps`. The role writes `/opt/degen/services/compose.yml`, the
`api.{DOMAIN}` vhost with WebSocket, and the metrics paths `/indexer/metrics` and `/api/metrics` on port 9102 for
Prometheus (02 §12.2). The `DegenIndexerLag` and `DegenServiceDown` alerts start working on their own.

- Run one indexer per database: two instances do not corrupt data (a block is written in one transaction under the
  cursor), but they double the load on the node.
- The API scales horizontally: WS frames go through Redis and the `seq` is shared.
- `RPC_URL`/`REST_URL` default to the network's public endpoints. If the indexer sits next to an RPC node, put the
  node's private address in `env` (`RPC_URL`, `RPC_WS_URL`, `REST_URL`).

Without Ansible, `docker compose -f docker-compose.services.yml up -d --build` from the repository root starts the
same set (§7).

---

## 6. Migrations and reindexing

- Migrations live in `services/shared/migrations/NNNN_*.sql`. The indexer applies them on start under an advisory
  lock, so two instances starting at once are safe. The API never runs migrations.
- By hand: `docker compose exec indexer node dist/main.js migrate` (or `pnpm --filter @degen/service-indexer migrate`
  from source).
- Never edit an applied migration: schema changes go into a new file with the next number. The `schema_migrations`
  table lists applied versions.
- Full reindex (after a processor logic change or a broken database):
  1. stop the indexer;
  2. run `drop schema public cascade; create schema public;` in the indexer database, then `FLUSHDB` in Redis;
  3. start the indexer: migrations → backfill from genesis (≈540 empty blocks/s on localnet; on devnet it depends on
     the RPC);
  4. the API keeps answering during the backfill, and `indexerLagBlocks` in `/v1/status` shows the lag.
- Chain reconciliation: `docker compose exec -T indexer node dist/main.js reconcile --sample 500`. Exit code 1 and
  `mismatch` lines in the log mean a reindex is due. A daily systemd timer or cron job works well.
- Partitions: `trades` is monthly (created automatically), `events_raw` covers 100 000 heights per partition and is
  kept 30 days (hourly cleanup).

---

## 7. Local development and Docker

- Full stack: `pnpm dev:stack` (degend + postgres + redis + indexer + api). The command prints a URL table; the API is
  at `http://localhost:8080`.
- Services only, against your own node: `docker compose -f docker-compose.services.yml up -d --build`. On Linux
  `make -C chain localnet` listens on `127.0.0.1`, which containers cannot reach. Start it with `LOCALNET_BIND=0.0.0.0`
  or use `pnpm dev:stack`.
- Optional secrets for a local sign-in and moderation check: copy `services/api/.env.example` to `services/api/.env`
  and fill in `SESSION_SECRET` and `MODERATORS`.
- If Docker Hub answers `429 Too Many Requests`, build through a mirror:
  `docker build --build-arg NODE_IMAGE=mirror.gcr.io/library/node -f services/api/Dockerfile .`. For `postgres:16` and
  `redis:7`: `docker pull mirror.gcr.io/library/postgres:16 && docker tag mirror.gcr.io/library/postgres:16 postgres:16`.
- Behind a corporate proxy that intercepts TLS, `corepack`/`pnpm` inside the build fail with
  `SELF_SIGNED_CERT_IN_CHAIN`. The build stage then needs the proxy CA (`NODE_EXTRA_CA_CERTS`) and `--network host`. CI
  and ordinary machines do not need this.
- Tests with a database:
  `TEST_DATABASE_URL=postgres://postgres@localhost:5432/degen_test TEST_REDIS_URL=redis://localhost:6379/1 pnpm test`.
  Each package creates its own database `degen_test_<suite>`.

---

## 8. Error → cause

| Symptom                                                       | Cause                                                                                                                      | What to do                                                                                                      |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL is required` / `REDIS_URL is required` on start | a required variable is missing                                                                                             | set it in env or `vault_services_env`                                                                           |
| `SESSION_SECRET must be at least 32 characters`               | secret too short                                                                                                           | `openssl rand -hex 32`                                                                                          |
| `/healthz` 503, `missingEnv: [...]`                           | optional secrets are missing; those features answer 503                                                                    | set the listed variables (only names are shown)                                                                 |
| `/healthz` 503, `db: "down"` or `redis: "down"`               | no connection to the database or Redis                                                                                     | check the URL, the compose network, the password                                                                |
| `/healthz` 503, `rpc: "down"`                                 | the API cannot reach `{RPC_URL}/status`                                                                                    | check `RPC_URL` and access from the container                                                                   |
| `indexerLagBlocks` grows, alert `DegenIndexerLag`             | the indexer died, slow RPC, or a failing block                                                                             | indexer logs (`block processing failed`), `degen_indexer_block_errors_total`; reindex if the error repeats (§6) |
| `relation "…" does not exist` in the API                      | the API started before migrations, or the database is empty                                                                | wait for the indexer to start or run `migrate`                                                                  |
| `POST /v1/media` → 503 `Media uploads is not configured`      | one of the `S3_*` variables is missing                                                                                     | §3                                                                                                              |
| Upload works but `https://media.{DOMAIN}/….webp` is 404       | no path rewrite `/x` → `/media/x`                                                                                          | Transform Rule from §3.1 step 3                                                                                 |
| X → `?x=error&reason=not_configured`                          | no `X_CLIENT_ID`                                                                                                           | §4                                                                                                              |
| X → `reason=state`                                            | the `degen_x_oauth` cookie was lost or expired (10 min), another browser, or the in-app browser blocks cookies             | start again from the same page; check that `API_PUBLIC_URL` is the domain the user actually opens               |
| X → `reason=signin`                                           | the session expired between start and callback                                                                             | sign in again and retry                                                                                         |
| X → `reason=denied`                                           | the user pressed Cancel on X                                                                                               | —                                                                                                               |
| X → `reason=taken`                                            | this X account is already linked to another address                                                                        | unlink it there or use another account                                                                          |
| X → `reason=failed`                                           | X rejected the code exchange: the portal callback does not match character for character, wrong Client Secret, or app type | check §4 steps 2–3; the API log has X's response status                                                         |
| X immediately shows "Something went wrong"                    | the requested callback is not registered in the portal                                                                     | add the exact `{API_PUBLIC_URL}/v1/auth/x/callback`                                                             |
| `POST` from a site → 403 `FORBIDDEN` (origin)                 | `Origin` is not in the allowlist                                                                                           | add your domain to `ALLOWED_ORIGINS`; `{DOMAIN}` subdomains and the 00 §6 ports are allowed already             |
| 429 `RATE_LIMITED` for all users at once                      | the API sees one IP for everyone: `TRUST_PROXY=0` behind nginx, or a missing hop                                           | `TRUST_PROXY=1` (nginx on the host), `2` with a CDN in front of nginx                                           |
| `/v1/internal/*` → 403                                        | the caller's IP is not in `INTERNAL_ALLOWED_IPS` (or not private when the list is empty)                                   | add the service's IP/CIDR                                                                                       |
| `/v1/internal/*` → 401 / 503                                  | wrong token / `INTERNAL_TOKEN` not set                                                                                     | compare the token with the faucet and quests                                                                    |
| WS closes with code 1013                                      | the client reads too slowly (over 4 MB buffered)                                                                           | fewer subscriptions on the client; the SDK reconnects itself                                                    |
| WS upgrade → 429                                              | more than 50 connections from one IP                                                                                       | check `TRUST_PROXY`; otherwise it is the real limit                                                             |
| WS closes after 45 s                                          | the client does not answer pings                                                                                           | the SDK answers itself; a custom client must reply with pong                                                    |
| `reconcile` logs `mismatch`                                   | the indexer missed or mishandled an event                                                                                  | file a bug with the height from the log, reindex (§6)                                                           |
| Image build: `429 Too Many Requests`                          | Docker Hub limit                                                                                                           | mirror, §7                                                                                                      |
| Image build: `SELF_SIGNED_CERT_IN_CHAIN`                      | TLS-intercepting proxy                                                                                                     | §7                                                                                                              |

---

## 9. Manual checks

1. `pnpm dev:stack`: `api` is `up` in the table, and `curl localhost:8080/v1/status` shows `indexerLagBlocks` 0.
2. `make -C chain smoke-defi`, then `pnpm indexer:reconcile`: exit code 0.
3. On a site (after P08/P11) sign in with a signature: DevTools shows the `degen_session` cookie (HttpOnly).
4. Upload a token image: the `url` opens and the response has `content-type: image/webp`.
5. Link X on devnet with a real app (§4): the profile shows the handle, and linking the same account to another
   address gives `reason=taken`.
6. A moderator hides a token: it disappears from `/v1/tokens` and Pulse, and `/v1/admin/log` has the entry.
7. A trade on localnet shows up on an open WS `trades:{ta}` in under 1 s.
8. On a server: `REDIS_URL=redis://localhost:6379/5 pnpm --filter @degen/service-api load:ws` from a machine next to
   the API (through nginx: **UNVERIFIED**).
