# @degen/security-load — P19 load harness

Load generators for the P19 §3 targets. Results are JSON files in `results/` (one per run) and
are summarized in `security/report-*.md`.

| Target (P19 §3)                                            | Tool                                                                                                        | Where it must pass                            |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Chain: 200 tx/s of buy, sell, swap and send for 30 minutes | `src/chain-load.ts`                                                                                         | devnet (M2 launch checklist §7)               |
| API: 2,000 WS clients, p95 trade delivery ≤ 1 s            | `pnpm --filter @degen/service-api load:ws` (hub) and `src/api-load.ts` (live stack)                         | the real API host behind nginx                |
| API: 300 rps REST                                          | `src/api-load.ts`                                                                                           | the real API host behind nginx                |
| UI: Pulse and Screener at 50 trades/s hold 60 fps          | `PERF_TPS=50 pnpm --filter @degen/trade perf:pulse`, `pnpm --filter @degen/screener perf:seed` + `perf:fps` | a mid-range phone (manual DevTools recording) |

## Chain load

```bash
# localnet (single node), the funder defaults to the PUBLIC test key alice
make -C chain localnet &                      # or LOCALNET_HOME=… chain/scripts/localnet.sh all
pnpm --filter @degen/security-load chain -- --tps 200 --duration 300 --wallets 600 \
  --node-pid "$(pgrep -f 'degend start')" --node-home ~/.degen

# devnet: a funded key, never the testnet (the script refuses DEGEN_ENV=testnet)
DEGEN_ENV=devnet LOAD_FUNDER_MNEMONIC='…' pnpm --filter @degen/security-load chain -- --tps 200 --duration 1800
```

Setup (once per run): a curve coin with a dev buy, a plain token with an AMM pool, and every load
wallet funded with DEGEN, curve tokens and pool tokens in `MsgMultiSend` batches of 100. The load
wallets come from a fresh random mnemonic that lives only in memory. Then a constant-rate loop
picks an idle wallet for each due transaction (`--mix buy:40,sell:20,swap:25,send:15`); the SDK
`TxManager` keeps sequences locally, so a wallet can have several transactions in one block.
Every transaction carries the terminal memo tag plus `load=p19`.

Output: CheckTx results by code, broadcast latency, block interval, txs and gas per block,
DeliverTx failures, mempool size sampled every second, and for a local node the CPU seconds and
data growth of `degend`. On devnet read CPU, disk and p2p from the P04 Grafana dashboard.

| Env                     | Meaning                                                 |
| ----------------------- | ------------------------------------------------------- |
| `DEGEN_ENV`             | `local` (default) or `devnet`                           |
| `LOAD_FUNDER_MNEMONIC`  | funded key for the setup; required outside the localnet |
| `LOAD_RPC`, `LOAD_REST` | endpoint overrides                                      |

## API load

```bash
# a running API (and indexer) with trades flowing, for example during a chain load run;
# REST and WS in separate processes so the generator's own event loop stays out of the numbers
pnpm --filter @degen/security-load api -- --rps 0   --duration 150 --ws-clients 500 --spread-ips 64 &
pnpm --filter @degen/security-load api -- --rps 300 --duration 120 --ws-clients 0   --spread-ips 64
# 2,000 clients on one WS hub (P06 harness: in-process hub, forked clients, real Redis)
REDIS_URL=redis://localhost:6379/5 pnpm --filter @degen/service-api load:ws -- --clients 2000 --subs 5 --tps 50 --seconds 60
```

The API allows 50 WS connections and `RATE_LIMIT_PER_SECOND` / `RATE_LIMIT_PER_MINUTE` requests
per source IP. Against an API started with `TRUST_PROXY=1` and reached from a private address (a
local or test deployment), `--spread-ips N` sends every request and WS upgrade with an
`X-Forwarded-For` from a pool of N addresses in `10.77.0.0/16`, as nginx does for many users, so
the production limits stay on. Behind a real nginx the API takes the address nginx appends, so the
pool has no effect there: run several generator hosts (2,000 clients = 40 hosts at 50). Each
result records the generator's own event-loop delay; when it is high, the latencies include it.

Each WS frame gives two numbers: hub latency (receive − frame `ts`) and end to end (receive −
trade `ts`, which includes the block interval and indexing).

| Env                       | Meaning                                     |
| ------------------------- | ------------------------------------------- |
| `DEGEN_ENV`               | `local` (default) or `devnet`               |
| `LOAD_API`, `LOAD_API_WS` | REST base (with `/v1`) and WS URL overrides |

## UI frame rate

```bash
PERF_TPS=50 PERF_SECONDS=30 pnpm --filter @degen/trade perf:pulse   # Pulse, SDK mock indexer, prod build
pnpm --filter @degen/screener perf:seed -- --count 500 --rate 200 --seconds 120 &
pnpm --filter @degen/screener perf:fps -- --rows 500 --mobile --cpu 4
```

Headless Chromium on a server is not a phone: record a DevTools performance trace on a mid-range
Android phone and an iPhone before calling the UI target met.

## Tests

`pnpm --filter @degen/security-load test` covers the statistics and pacing helpers.
