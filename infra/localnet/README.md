# infra/localnet — local stack

One command brings up everything that already exists in the repo:

```bash
pnpm dev:stack          # start + wait for health + print the URL table
pnpm dev:stack:down     # stop containers, keep volumes
pnpm dev:stack:reset    # stop, delete volumes (chain state, genesis, DB), start again
pnpm e2e                # Playwright suite against the running stack
```

Requirements: Docker with the compose plugin (v2.24+ for `env_file.required`), Node 22, pnpm.

## Services and profiles

| Service         | Profile | Host port                                     | Lands in | Health probe                                        |
| --------------- | ------- | --------------------------------------------- | -------- | --------------------------------------------------- |
| `postgres` (16) | —       | 127.0.0.1:5432                                | P00      | `select current_database()` on `degen_indexer`      |
| `redis` (7)     | —       | 127.0.0.1:6379                                | P00      | RESP `PING` → `+PONG`                               |
| `degend`        | `chain` | 26657 RPC · 26656 p2p · 1317 REST · 9090 gRPC | P01      | RPC `/status`, `node_info.network` = local chain ID |
| `indexer`       | `data`  | —                                             | P06      | (covered by the API probe)                          |
| `api`           | `data`  | 127.0.0.1:8080                                | P06      | `GET /v1/status`, `chainId` = local chain ID        |

`pnpm dev:stack` enables a profile automatically once its files exist (`chain/Dockerfile` → `chain`;
`services/indexer/Dockerfile` + `services/api/Dockerfile` → `data`). Override with
`DEV_STACK_PROFILES="chain data"` or `DEV_STACK_PROFILES=none`.

Chain and API URLs in the table come from `@degen/config` (`ENDPOINTS.local`), app ports from `APP_PORTS`.

## Files

| File                                    | What                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `docker-compose.yml`                    | services, profiles, volumes, healthchecks                                                                                             |
| `chain.env`                             | **generated** by `pnpm codegen` from `packages/config/chain.json` (chain ID, prefix, denom…) and passed to `degend`, `indexer`, `api` |
| `postgres/init/01-create-indexer-db.sh` | creates `degen_indexer` on first start                                                                                                |
| `stack.ts`                              | `up` / `down` / `reset`                                                                                                               |
| `wait.ts`, `lib/health.ts`              | health probes: RPC `/status`, `GET :8080/v1/status`, Postgres, Redis                                                                  |
| `e2e/`                                  | Playwright tests (`pnpm e2e`)                                                                                                         |
| `.env.example`                          | optional local overrides (user/password/ports/timeout)                                                                                |

## Env

Copy `.env.example` to `infra/localnet/.env` only if you need overrides; empty values fall back to defaults.

| Variable                                    | Default           | Meaning                                 |
| ------------------------------------------- | ----------------- | --------------------------------------- |
| `LOCALNET_PG_USER` / `LOCALNET_PG_PASSWORD` | `degen` / `degen` | local-only Postgres credentials         |
| `LOCALNET_PG_PORT`                          | `5432`            | host port of Postgres                   |
| `LOCALNET_REDIS_PORT`                       | `6379`            | host port of Redis                      |
| `LOCALNET_WAIT_TIMEOUT`                     | `180`             | seconds to wait for health              |
| `DEV_STACK_PROFILES`                        | auto              | `chain`, `data`, `chain data` or `none` |

## Contract for the blocks that plug in here

- **P01 (`degend`)** — `chain/Dockerfile` builds an image whose user home is `/home/degen` (node home
  `/home/degen/.degen`, mounted as the `degend-data` volume). On an empty home the entrypoint initialises a
  single-node localnet from `chain/scripts/genesis` using the `DEGEN_*` variables of `chain.env`, then starts the node
  with RPC on `0.0.0.0:26657`, REST on `0.0.0.0:1317`, gRPC on `0.0.0.0:9090`. The image `HEALTHCHECK` probes RPC
  `/status`. `pnpm dev:stack:reset` deletes the volume, so the next start recreates genesis.
- **P06 (`indexer`, `api`)** — Dockerfiles at `services/indexer/Dockerfile` and `services/api/Dockerfile`, built
  with the repo root as context. They read `DATABASE_URL`, `REDIS_URL`, `RPC_URL`, `RPC_WS_URL`, `REST_URL` (set here),
  the `DEGEN_*` identity from `chain.env`, and optional secrets from `services/<name>/.env`. The API listens on `PORT`
  (8080) and serves `GET /v1/status` (`NetworkStatus`, 02 §3).
