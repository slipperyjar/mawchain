# @degen/service-bridge-attester — bridge attester and relayer

One binary for every bridge role (block **P14**). Each attester runs its own instance with its own
keys on its own server; the threshold (2 of 3 on the testnet, TUNE) means one attester alone can
neither mint on Degen nor release on an external chain.

> **Testnet bridge operated by a federated set of attesters. Do not send mainnet assets.** The
> security model is limits, pauses, reconciliation and honest expectations, not trustlessness.

Setup, keys and deployments: [SETUP.md](SETUP.md). Incidents: [infra/runbooks/bridge.md](../../infra/runbooks/bridge.md).

## Roles (`ATTESTER_ROLES`, default all)

| Role        | Loop (period)          | What                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `watch`     | `POLL_MS`              | finalized deposits of every chain (EVM: `Deposit` logs after `confirmations` blocks, in ranges of `EVM_LOG_RANGE`; Solana: deposit receipts by nonce at `finalized`), checked (recipient, asset, limits) and voted with `MsgSubmitInbound`. The cursor lives in Postgres (`bridge.cursors`), so a restart resumes and a re-vote is harmless (`duplicate`) |
| `sign`      | `POLL_MS`              | withdrawals in `REQUESTED`: rebuilds the release payload locally, compares it byte for byte with the chain's `release_payload`, signs with the attester's external key and sends `MsgSubmitOutboundSig`; a mismatch is never signed                                                                                                                       |
| `relay`     | `POLL_MS`              | `SIGNED` withdrawals: the primary relayer is `outboundId mod N`; the others take over after `RELAY_GRACE_MS`. Releases on the external chain, retries with backoff (doubling up to 10 min, `bridge.relays`) and treats a release by someone else as done                                                                                                  |
| `reconcile` | `RECONCILE_MS` (5 min) | per asset: vault on the origin chain ≥ wrapped supply on Degen. A shortfall logs an error and, with `AUTO_PAUSE=true` and the guardian keys on this host, pauses Degen, the EVM contract and the Solana program. Refused deposits are retried here                                                                                                        |
| (all)       | 30 s                   | monitoring gauges: backlog per stage, age of the oldest item, gas wallet balances                                                                                                                                                                                                                                                                         |

Deposits x/bridge refuses (bad recipient, disabled asset) are parked in `bridge.inbound_rejections`
and retried every reconcile period, so a params fix lets them through without a rescan.

## Run

```bash
pnpm i
cp services/bridge-attester/.env.example services/bridge-attester/.env   # fill it, SETUP.md
pnpm --filter @degen/service-bridge-attester start                       # tsx src/main.ts
pnpm --filter @degen/service-bridge-attester build                       # bundle → dist/main.js
docker build -f services/bridge-attester/Dockerfile -t degen-bridge-attester .
```

All three attesters, the nodes and the contracts together: `infra/bridge-stand` (E2E stand).

## Env

Every variable is in [.env.example](.env.example) (no values). Keys live only in the server env
(a secrets manager or a root-only env file), never in the repository, never in `VITE_` variables.

| Variable                                                          | Default                      | What                                                                                                                   |
| ----------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                    | required                     | Postgres; the service owns the `bridge` schema (migrations run at start)                                               |
| `ATTESTER_MNEMONIC`                                               | required                     | Degen operator account of this attester (votes and signatures; needs DEGEN for fees)                                   |
| `ATTESTER_ROLES`                                                  | `watch,sign,relay,reconcile` | roles above                                                                                                            |
| `ATTESTER_CHAINS`                                                 | all of `DEGEN_ENV`           | subset of `bridge.json` chain ids                                                                                      |
| `ATTESTER_EVM_KEY`, `ATTESTER_SOLANA_SEED`                        | — (role `sign`)              | release signing keys; must equal `evm_signer` / `solana_signer` of this attester in x/bridge params (checked at start) |
| `RELAYER_EVM_KEY`, `RELAYER_SOLANA_SECRET`                        | — (role `relay`)             | hot wallets that pay release gas (keep small, top up)                                                                  |
| `AUTO_PAUSE`                                                      | `false`                      | pause every side on a reconcile shortfall; needs role `reconcile` and the guardian keys                                |
| `GUARDIAN_MNEMONIC`, `GUARDIAN_EVM_KEY`, `GUARDIAN_SOLANA_SECRET` | —                            | guardian keys, only on the one host that auto-pauses                                                                   |
| `DEGEN_ENV`                                                       | `local`                      | `local`, `devnet` or `testnet`: chain id, endpoints and the `bridge.json` network set                                  |
| `RPC_URL`, `REST_URL`                                             | from `@degen/config`         | Degen endpoints                                                                                                        |
| `BRIDGE_RPC_<ID>`, `BRIDGE_WS_<ID>`, `BRIDGE_ADDRESS_<ID>`        | from `bridge.json`           | per chain id in upper case with underscores, e.g. `BRIDGE_RPC_BASE_SEPOLIA`                                            |
| `BRIDGE_START_BLOCK_<ID>`                                         | —                            | EVM: block of the contract deployment, where the first scan starts                                                     |
| `POLL_MS`                                                         | 1000 local, 4000 otherwise   | watch, sign and relay period                                                                                           |
| `RECONCILE_MS`                                                    | 300000                       | reconciliation period                                                                                                  |
| `RELAY_GRACE_MS`                                                  | 5000 local, 60000 otherwise  | how long fallback relayers wait for the primary                                                                        |
| `EVM_LOG_RANGE`                                                   | 2000                         | blocks per `eth_getLogs` request                                                                                       |
| `METRICS_PORT`                                                    | 9467                         | Prometheus `/metrics` (also the Docker health check)                                                                   |
| `LOG_LEVEL`                                                       | `info`                       | pino level                                                                                                             |

Solana secrets accept the `solana-keygen` JSON array or base58 of the 64 bytes; the signing seed is
32 bytes of hex.

## Metrics (02 §12.2)

| Metric                                                                                            | Labels            | Meaning                                                                                                          |
| ------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| `degen_bridge_paused`                                                                             | `side`            | 1 while Degen or an external side is paused                                                                      |
| `degen_bridge_reconcile_ok`                                                                       | `chain`, `asset`  | 1 when the vault covers the wrapped supply                                                                       |
| `degen_bridge_reconcile_margin`                                                                   | `chain`, `asset`  | vault − supply, base units (negative = shortfall)                                                                |
| `degen_bridge_backlog`                                                                            | `chain`, `stage`  | `signing` (withdrawals collecting signatures), `release` (signed, not paid), `queued` (deposits over the window) |
| `degen_bridge_oldest_pending_seconds`                                                             | `chain`, `stage`  | age of the oldest item of a stage                                                                                |
| `degen_bridge_gas_balance`                                                                        | `side`, `wallet`  | relayer wallets and the Degen operator, base units                                                               |
| `degen_bridge_cursor`, `degen_bridge_scan_lag`                                                    | `chain`           | scan position and what is left to scan                                                                           |
| `degen_bridge_votes_total`, `degen_bridge_signatures_total`, `degen_bridge_releases_total`        | `chain`, `result` | work done                                                                                                        |
| `degen_bridge_payload_mismatch_total`                                                             | `chain`           | payloads this attester refused to sign                                                                           |
| `degen_bridge_rejections_pending`                                                                 | —                 | deposits parked after a refusal                                                                                  |
| `degen_bridge_reconcile_runs_total`, `degen_bridge_auto_pause_total`, `degen_bridge_errors_total` |                   | reconcile runs by result, auto-pauses by side, loop errors by component                                          |

Gauges in base units are float64 by Prometheus design: they feed alerts only and never flow back
into an amount. Alerts: `DegenBridgePaused`, `DegenBridgeReconcileMismatch`,
`DegenBridgeReleaseStuck`, `DegenBridgeSigningStuck`, `DegenBridgeGasLow`
(`infra/monitoring/prometheus/rules/degen.rules.yml`).

## Tests

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/degen_test \
TEST_REDIS_URL=redis://127.0.0.1:6379/1 pnpm --filter @degen/service-bridge-attester test
```

Loops against fake chains (votes once, cursor and pause, parked refusals, payload mismatch,
relayer failover and backoff, reconcile and auto-pause, gauges), env parsing, and the Postgres
store. The real chains: `infra/bridge-stand`.
