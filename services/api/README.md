# @degen/service-api — Indexer API

Block **P06**. Public REST `/v1/*` and WebSocket `/v1/ws` over the indexer's Postgres and Redis, sign-in without a
transaction (ADR-036), X linking, media uploads, the social layer (comments, profiles, token profiles, reports),
moderation and the internal API for the faucet (P09) and quests (P17). Port 8080. Contracts:
`docs/knowledge/02-interfaces.md` §1–§4, §6, §7, §11, §12. Testnet: tokens have no value.

Apps never call it with `fetch`: they use `DegenApi` / `DegenSocket` from `@degen/sdk` and the hooks of
`@degen/react`, which target this API (the P05 mock server is no longer needed by apps).

## Run

```bash
pnpm dev:stack                                   # degend + postgres + redis + indexer + api in docker → http://localhost:8080
# or against a node you run yourself:
docker compose -f docker-compose.services.yml up -d --build      # indexer + api + postgres + redis
# or from source (indexer running, see services/indexer/README.md):
export DATABASE_URL=postgres://postgres@localhost:5432/degen REDIS_URL=redis://localhost:6379
pnpm --filter @degen/service-api dev
```

`curl localhost:8080/v1/status` shows the chain, the indexer lag and `service.missingEnv` (names only). Without the
optional secrets the matching features answer 503 and name the missing variables. Server setup (R2, X Developer
Portal, Ansible, migrations, error table): [`SETUP.md`](SETUP.md).

| Script                                                                        | What                                                                                                                   |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @degen/service-api build`                                      | esbuild bundle `dist/main.js` (sharp stays external)                                                                   |
| `pnpm --filter @degen/service-api openapi`                                    | writes `openapi.json` (OpenAPI 3.1, no DB needed); the running API serves it at `/v1/openapi.json`                     |
| `REDIS_URL=redis://localhost:6379/5 pnpm --filter @degen/service-api load:ws` | WS hub load test: 1000 clients × 5 subscriptions, 50 trades/s; prints p50/p95/p99 and lost frames, exit 1 if p95 > 1 s |
| `pnpm --filter @degen/service-api test:e2e`                                   | live checks on a running localnet + indexer + api (SDK client, WS delivery ≤ 1 s)                                      |

Image: `docker build -f services/api/Dockerfile -t degen-api:local .` from the repository root.

## Routes

Full list with schemas: `GET /v1/openapi.json`; the table in 02 §3.

| Group            | Paths                                                                                                                                                               | Notes                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Network          | `/status`, `/search`, `/blocks`, `/txs`, `/validators`, `/names/*`                                                                                                  | `/status` adds `service` (02 §2 `ServiceHealth`)                                            |
| Tokens and pools | `/tokens`, `/tokens/:ta/{trades,candles,holders,top-traders,pools,profile}`, `/pulse`, `/trending`, `/pools/*`                                                      | `hidden` excluded; `&includeHidden=1` for moderators                                        |
| Wallets          | `/wallets/:addr/{portfolio,activity,trades,created,nfts,listed,nft-offers,nft-activity}`                                                                            |                                                                                             |
| NFT              | `/nft/collections/*` (+ `holders`, `history`, `activity?nft=`), `/nft/items/:addr/:id`, `/nft/drops`, `/nft/allowlists/:root`, `PUT /nft/collections/:addr/profile` | trait filter `traits=<json>`; profile: creator session                                      |
| Social           | `/comments`, `/profiles/*`, `/reports`, `PUT /tokens/:ta/profile`                                                                                                   | session; per-address limits                                                                 |
| Me               | `/me/watchlist`, `/me/settings/terminal`, `/me/tracked-wallets`                                                                                                     | session                                                                                     |
| Media            | `POST /media`, `POST /media/collection`                                                                                                                             | session; png/jpeg/webp/gif → webp, 30 per hour (kind `nft`: 1,000); collections 10 per hour |
| Auth             | `/auth/nonce`, `/auth/verify`, `/auth/me`, `/auth/logout`, `/auth/x/start`, `/auth/x/callback`                                                                      | ADR-036, cookie `degen_session`; X OAuth 2.0 + PKCE                                         |
| Moderation       | `/admin/{hide,unhide,verify,comments/:id,reports,log}`                                                                                                              | addresses in `MODERATORS`                                                                   |
| Internal         | `/internal/quests/check`, `/internal/address/:addr/meta`, `/internal/hidden`                                                                                        | Bearer `INTERNAL_TOKEN` + IP allowlist                                                      |
| Probes           | `/healthz` (outside `/v1`), metrics on `METRICS_PORT`                                                                                                               |                                                                                             |

WebSocket `/v1/ws` (02 §4): one Redis subscriber per instance, channels are reference-counted; frames come ready from
the indexer's Lua publisher with a per-channel `seq`. 200 subscriptions and 50 connections per IP, 4 KB client
messages, ping every 20 s, close after 45 s of silence, close 1013 for slow consumers (> 4 MB buffered). `tx:{hash}`
answers from the DB at once when the tx is already indexed.

## Security

- Session cookie `degen_session` = `base64url(JSON{addr,exp}).HMAC-SHA256(SESSION_SECRET)`, `HttpOnly; Secure;
SameSite=Lax`, `Domain=.{DOMAIN}` outside localnet, 30 days, checked with `timingSafeEqual`. Nonces are one-time
  (`delete … returning`) and live 5 minutes.
- CSRF: unsafe methods need a JSON content type (multipart only for `/v1/media`) and an `Origin` from the allowlist
  (`*.{DOMAIN}`, `{DOMAIN}`, localhost ports of 00 §6, plus `ALLOWED_ORIGINS`).
- X: the access token is used once for `users/me` and revoked right away; nothing from X except handle, user ID,
  account creation date and followers is stored. One X account links to one address.
- User text (comments, profiles, token profile links, NFT metadata) is cleaned of control, bidi and zero-width
  characters and stored as plain text; token profile links must be `https:` URLs.
- Uploads: magic bytes, size limits, re-encode to webp, EXIF dropped; files are addressed by the sha256 of the output.
- Internal API: token compared in constant time, IP allowlist (`INTERNAL_ALLOWED_IPS`, private ranges when empty),
  not rate limited.
- Money: amounts are integer strings in base units, `BigInt` in code, prices and quote values decimal strings.

## Env

Template: `.env.example` (empty values). Secrets live only in the server env, never in `VITE_` variables.

| Variable                                                                  | Default                                                    | Meaning                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `REDIS_URL`                                               | — (required)                                               | the indexer's Postgres and Redis                                                                                                                                                                                                      |
| `DEGEN_ENV`                                                               | `local`                                                    | network from `@degen/config`                                                                                                                                                                                                          |
| `RPC_URL`, `REST_URL`                                                     | the network's endpoints                                    | health probe (RPC), `stake` quest and names params (REST)                                                                                                                                                                             |
| `API_ROLE`                                                                | `all`                                                      | `rest`: REST only, WebSocket upgrades refused; `ws`: the hub and `/healthz` only, every REST route 404 and no media cron. Run both behind one host (nginx sends `/v1/ws` to the ws replicas) so the live fan-out never slows REST     |
| `PORT`, `HOST`, `METRICS_PORT`                                            | 8080, `0.0.0.0`, 9465                                      |                                                                                                                                                                                                                                       |
| `API_PUBLIC_URL`                                                          | `https://api.{DOMAIN}` (local: `http://localhost:8080`)    | OpenAPI server URL and the X callback `{API_PUBLIC_URL}/v1/auth/x/callback`                                                                                                                                                           |
| `SITE_URL`                                                                | `https://{DOMAIN}` (local: `http://localhost:3000`)        | fallback redirect after X linking                                                                                                                                                                                                     |
| `ALLOWED_ORIGINS`                                                         | —                                                          | extra CORS/CSRF origins, comma-separated                                                                                                                                                                                              |
| `TRUST_PROXY`                                                             | 1 outside local, 0 on local                                | proxies in front of the API: 1 = nginx on the host, 2 = a CDN in front of nginx. The client IP is that many `X-Forwarded-For` entries from the right, and only when the socket peer is a private address, so a client cannot spoof it |
| `RATE_LIMIT_PER_SECOND`, `RATE_LIMIT_PER_MINUTE`                          | 60, 600                                                    | public per-IP limits (02 §3)                                                                                                                                                                                                          |
| `SESSION_SECRET`                                                          | —                                                          | ≥ 32 characters; sign-in, sessions, X state cookie                                                                                                                                                                                    |
| `INTERNAL_TOKEN`                                                          | —                                                          | ≥ 24 characters; `/v1/internal/*`                                                                                                                                                                                                     |
| `INTERNAL_ALLOWED_IPS`                                                    | — (private ranges)                                         | IPs and CIDRs for `/v1/internal/*`                                                                                                                                                                                                    |
| `INTERNAL_ADMIN_ALLOWED_IPS`                                              | — (private ranges)                                         | IPs and CIDRs for the moderation route `POST /v1/internal/hidden`, checked on top of `INTERNAL_ALLOWED_IPS` (P19)                                                                                                                     |
| `X_CLIENT_ID`, `X_CLIENT_SECRET`                                          | —                                                          | X OAuth 2.0 app; without the secret the client is treated as public (PKCE only)                                                                                                                                                       |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION` | —, —, —, —, `auto`                                         | R2/S3 for media                                                                                                                                                                                                                       |
| `MEDIA_BASE_URL`                                                          | `https://media.{DOMAIN}`                                   | public URL prefix of uploads                                                                                                                                                                                                          |
| `MEDIA_DIR`                                                               | `.data/media` (local without S3 only)                      | uploads on disk, served at `/media/{key}` (images, collection documents, allowlists)                                                                                                                                                  |
| `NFT_URI_BASE_URL`                                                        | `MEDIA_BASE_URL` when https, else `https://media.{DOMAIN}` | https base of on-chain NFT URIs and metadata images (`POST /media/collection`, P15)                                                                                                                                                   |
| `MODERATORS`                                                              | —                                                          | moderator addresses, comma-separated                                                                                                                                                                                                  |
| `API_VALIDATE_RESPONSES`                                                  | `true`                                                     | validate every response against the DTO schema (500 on mismatch)                                                                                                                                                                      |
| `LOG_LEVEL`                                                               | `info`                                                     | pino                                                                                                                                                                                                                                  |

## Metrics

`degen_ws_clients`, `degen_ws_msgs_per_sec`, `degen_ws_messages_sent_total`, `degen_ws_slow_consumers_total`,
`degen_http_requests_total{route,method,status}`, `degen_http_request_ms{route}`. Prometheus job: `api`.

## Tests

```bash
TEST_DATABASE_URL=postgres://postgres@localhost:5432/degen_test TEST_REDIS_URL=redis://localhost:6379/1 \
  pnpm --filter @degen/service-api test
```

- `test/unit.test.ts`: session cookie, origin allowlist, X OAuth helpers (state, PKCE, user parsing), media, internal API guard, quest params.
- `test/integration/api.test.ts`: the e2e localnet fixture is replayed through the indexer, then every endpoint is
  called and validated by its DTO schema (contract test), plus sign-in, X linking against a fake X, media, social,
  moderation, internal API and quests.
- `test/integration/nft-market.test.ts`: P15 routes on a seeded collection: windows, holders, history, allowlists,
  collection publishing (documents, placeholder, allowlists), banners, item and wallet NFT activity.
- `test/integration/ws.test.ts`: the hub on a real listening server: subscribe → publisher frame → client, `seq`,
  limits, `tx:` catch-up, origin check, idle close.
- Integration suites use their own database `<db>_api` and Redis DB (offset 1); in CI missing variables fail the run.

Measured locally: WS load test 1000 clients × 5 subscriptions at 50 trades/s — p95 6 ms, p99 9 ms, 375 000 of
375 000 frames delivered (hub and clients on one 4 vCPU host, no nginx in between). On a real server behind
nginx: **UNVERIFIED**.
