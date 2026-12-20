# @degen/service-indexer — Indexer

Block **P06**. Reads CometBFT blocks and stores everything the apps show in Postgres and Redis: blocks and
transactions, balances, tokens and curves, pools, trades, candles, positions and PnL, `address_meta` (first funder),
NFTs (metadata, traits, rarity), names, validator uptime. After each block it publishes WS frames to Redis for the
API hub. Contracts: `docs/knowledge/02-interfaces.md`; DB schema: `services/shared/migrations/`. Testnet: tokens
have no value.

```
CometBFT RPC ──(WS NewBlock + HTTP block, block_results)──► ingester (cursor in indexer_state, backfill from genesis)
   └─► BlockProcessor: one DB transaction per block, idempotent on (height, tx_index, event_index)
   └─► after commit: Redis pub/sub (Lua: per-channel seq + ready frame) ──► WS hub in services/api
stats worker (every 1 s): m5/h1/h6/h24 windows, holders, risk, trending, Pulse, pool and collection stats
metadata worker: NFT metadata (SSRF guard, timeouts, size limits, sanitising) → traits, rarity
validators poller: validator set and commit signatures (uptime)
maintenance (hourly, one instance via a Redis lock): drops events_raw partitions older than 30 days, expired nonces
```

## Run

```bash
pnpm i
make -C chain localnet                         # node on 26657/1317 (or `pnpm dev:stack`: everything in docker)
export DATABASE_URL=postgres://postgres@localhost:5432/degen REDIS_URL=redis://localhost:6379
pnpm --filter @degen/service-indexer dev       # migrate → run, restarts on change
```

| Command (`tsx src/main.ts <cmd>`, `node dist/main.js <cmd>` in the image) | What it does                                                                                                                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `run` (default)                                                           | migrations, then ingester, stats, metadata, validators, maintenance                                                                                                                              |
| `migrate`                                                                 | migrations only (advisory lock: safe with several instances)                                                                                                                                     |
| `reconcile [--sample N]`                                                  | compares the DB with chain REST at the indexer height (balances, token supply, curves, pools, names, NFT owners, listings); exit code 1 on any mismatch. From the root: `pnpm indexer:reconcile` |

`pnpm --filter @degen/service-indexer build` bundles `dist/main.js` (esbuild, one file). Image:
`docker build -f services/indexer/Dockerfile -t degen-indexer:local .` from the repository root. Running it
together with the API: `services/api/README.md`; servers and env: `services/api/SETUP.md`.

## Env

Network identity (chain ID, prefix, denom, default endpoints) comes from `@degen/config` by `DEGEN_ENV`, not from
env. Template: `.env.example`.

| Variable                            | Default                                      | Meaning                                                             |
| ----------------------------------- | -------------------------------------------- | ------------------------------------------------------------------- |
| `DATABASE_URL`                      | — (required)                                 | Postgres 16                                                         |
| `REDIS_URL`                         | — (required)                                 | Redis 7: cache, WS pub/sub, channel seq                             |
| `DEGEN_ENV`                         | `local`                                      | `local` / `devnet` / `testnet` (`@degen/config`)                    |
| `RPC_URL`, `RPC_WS_URL`, `REST_URL` | the network's endpoints from `@degen/config` | node; WS is `ws://…:26657/websocket`                                |
| `METRICS_PORT`                      | 9464                                         | Prometheus `/metrics` (02 §12.2); 0 turns it off                    |
| `INDEXER_FETCH_CONCURRENCY`         | 24                                           | parallel `block` + `block_results` requests while backfilling       |
| `INDEXER_BACKFILL_LAG`              | 20                                           | how close to the tip backfill switches to live mode                 |
| `STATS_INTERVAL_MS`                 | 1000                                         | stats worker tick                                                   |
| `IPFS_GATEWAY`                      | `https://ipfs.io/ipfs/`                      | gateway for `ipfs://` NFT metadata                                  |
| `METADATA_ALLOW_PRIVATE_HOSTS`      | `false`                                      | allow metadata from private addresses (localnet only)               |
| `NFT_URI_READ_URL`                  | —                                            | localnet: read the NFT URI base from here (`http://api:8080/media`) |
| `NFT_URI_BASE_URL`                  | `https://media.{DOMAIN}`                     | the on-chain NFT URI base that `NFT_URI_READ_URL` stands in for     |
| `METADATA_URL_ALIAS`                | —                                            | extra `from=to` URL prefixes read from another base                 |
| `LOG_LEVEL`                         | `info`                                       | pino                                                                |

## Metrics

`degen_indexer_height`, `degen_indexer_lag_blocks` (alert `DegenIndexerLag`), `degen_block_process_ms`,
`degen_indexer_trades_total`, `degen_indexer_block_errors_total`, `degen_indexer_ws_published_total`,
`degen_stats_tick_ms`, `degen_nft_metadata_fetch_total`. Prometheus job: `indexer`.

## Tests

```bash
pnpm --filter @degen/service-indexer test      # unit; integration runs when TEST_DATABASE_URL and TEST_REDIS_URL are set
TEST_DATABASE_URL=postgres://postgres@localhost:5432/degen_test TEST_REDIS_URL=redis://localhost:6379/1 \
  pnpm --filter @degen/service-indexer test
```

- `test/pure.test.ts`: SSRF guard, NFT metadata sanitising, launch phases, retention.
- `test/integration/pipeline.test.ts`: recorded localnet blocks (`test/fixtures/e2e.json.gz`, `nft-names.json.gz`)
  run through the processor; the tables are compared with reviewed snapshots `test/fixtures/*.snapshot.json`. After an
  intended change: `pnpm exec vitest run test/integration -u`, then read the diff.
- `test/integration/stats.test.ts`: candles, windows, price change and risk metrics against a hand calculation.
- The integration suites use their own database `<TEST_DATABASE_URL db>_indexer` and Redis DB (offset 0), so they run
  in parallel with the API suites. In CI (`CI` set) missing variables fail the run instead of skipping it.

Record a new fixture from a running localnet:
`pnpm --filter @degen/service-indexer fixtures:record -- --rpc http://127.0.0.1:26657 --from 1 --to 40 --name e2e`.

## Performance (measured on localnet, 4 vCPU)

- Backfill: 6218 blocks from genesis in 11.5 s (≈540 blocks/s, target ≥200), 1.5 ms per block on average.
- Block commit → WS frame at the client: 21–32 ms (API live e2e).
- A block with 100 trades in ≤150 ms: **UNVERIFIED** (localnet scenarios do not produce such blocks).
