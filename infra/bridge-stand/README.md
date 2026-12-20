# @degen/bridge-stand — bridge E2E stand

The whole bridge (block **P14**) on one machine: the Degen localnet, anvil as the EVM network,
`solana-test-validator` with the `degen_bridge` program, Postgres and **three attesters with
threshold 2**. `stand:up` deploys and initializes everything; `scenarios` runs the seven P14
scenarios against it. Every key is a TEST ONLY key derived from public bytes (`lib/keys.ts`).

## Run

```bash
pnpm i
# the Solana program (once, and after changes to contracts/solana-bridge):
docker run --rm -v "$PWD:/work" -w /work/contracts/solana-bridge solanafoundation/anchor:v0.32.1 anchor build

pnpm --filter @degen/bridge-stand stand:up      # nodes → deploy → init → fund → 3 attesters (≈2 min)
pnpm --filter @degen/bridge-stand scenarios     # the seven scenarios (≈80 s)
pnpm --filter @degen/bridge-stand stand:down    # stop everything, delete .stand/
pnpm --filter @degen/bridge-stand test          # unit tests of the stand helpers (no nodes)
```

`stand:up` needs Foundry (`forge`) on the host for the deploy script. Host ports are the localnet
defaults (26657, 1317, 9090, 8545, 8899/8900), so `pnpm dev:stack` must be down while the stand
runs; attester metrics are on 9471–9473, the compose Postgres on 55432. The bridge app in
development mode (`pnpm --filter @degen/bridge dev`) talks to the stand as is.

### Runtimes

| `STAND_RUNTIME`     | What runs where                                                                                                                                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compose` (default) | `docker-compose.yml`: anvil (Foundry image), Solana (Anchor image), degend (`chain/Dockerfile`), Postgres, attesters (`services/bridge-attester/Dockerfile`)                                                                                          |
| `process`           | local processes: `chain/build/degend` through `chain/scripts/localnet.sh`, `anvil`, `solana-test-validator` (or the Anchor image with host networking), attesters with tsx; Postgres from `STAND_DATABASE_URL` (its `bridge` schema is dropped first) |

Other env: `STAND_BUILD=false` reuses an existing `degen-bridge-attester:stand` image instead of
rebuilding it; `STAND_NODE_IMAGE` / `STAND_POSTGRES_IMAGE` / `STAND_SOLANA_IMAGE` swap base
images (registry mirrors); `STAND_LOG_LEVEL` sets the attesters' log level; `FOUNDRY_SOLC` +
`FOUNDRY_OFFLINE=true` for machines without access to the solc download host.

## What `stand:up` does

1. Writes `.stand/`: the x/bridge genesis params (`lib/params.ts`: the three attesters, threshold
   2, the guardian, the `local` networks and assets of `bridge.json`, the ETH window shrunk to
   0.3 ETH so the limit scenarios run in seconds) and one env file per attester.
2. Starts anvil, the validator with the program at its local id, Postgres and degend (genesis via
   `degend genesis set-bridge-params`), and waits for each.
3. EVM: `script/Deploy.s.sol` (the TEST ONLY USDC and the bridge land on the `bridge.json`
   addresses), gas for the relayers, the guardian and the user, 1M test USDC for the user.
4. Solana: airdrops, the local USDC mint (`contracts/solana-bridge/keys/`), `initialize` with the
   guardian as admin, both assets registered; waits until the config is `finalized`.
5. Degen: 1000 DEGEN from the localnet faucet key to each attester operator and the guardian.
6. Starts the three attesters (attester 1 holds the guardian keys and `AUTO_PAUSE=true`,
   `RECONCILE_MS=5000`) and waits for their metrics.

## Scenarios (`scenarios/bridge.test.ts`, in order)

| #   | Scenario                                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 0.1 ETH deposit on anvil → wrapped ETH minted to `alice` on Degen with ≥ threshold votes                                                                          |
| 2   | the same deposit voted again by an attester → refused (`ErrAlreadyProcessed`/`ErrDuplicateVote`), a non-attester vote → `ErrNotAttester`, supply unchanged        |
| 3   | 0.05 ETH withdrawal → burned on Degen, released on anvil (`released(id)`, the user's balance +0.05 exactly)                                                       |
| 4   | limits: a withdrawal over the 24 h window → `ErrLimitExceeded`; a deposit over the window → `QUEUED`, nothing minted; 1.5 ETH → the contract's `AmountOutOfRange` |
| 5   | the guardian pauses and unpauses Degen (`ErrBridgePaused` meanwhile), the EVM contract (`EnforcedPause`) and the Solana program                                   |
| 6   | attester 3 stopped: a 0.5 SOL deposit is minted with 2 votes and a 0.2 SOL withdrawal is released with 2 signatures; attester 3 restarts                          |
| 7   | the EVM vault drained (`anvil_setBalance`) → reconciliation auto-pauses all three sides; the vault restored → reconcile green → the guardian unpauses             |

## Files

| File                    | What                                                                             |
| ----------------------- | -------------------------------------------------------------------------------- |
| `stand.ts`              | `up`, `down`, `env` for both runtimes                                            |
| `docker-compose.yml`    | the compose runtime (attesters in the `attesters` profile)                       |
| `lib/keys.ts`           | TEST ONLY keys of every role                                                     |
| `lib/params.ts`         | x/bridge genesis params of the stand                                             |
| `lib/setup.ts`          | EVM, Solana and Degen setup after the nodes are up                               |
| `lib/stand-env.ts`      | endpoints, attester env per runtime                                              |
| `lib/procs.ts`          | process and compose control (the scenarios stop and restart attester 3)          |
| `scenarios/`            | the scenarios and their clients (viem, @solana/kit, the SDK `TxManager`)         |
| `.stand/` (git-ignored) | genesis params, attester env files, logs, the process runtime's ledgers and pids |

CI: the `bridge-stand` job of `.github/workflows/e2e.yml` (manual dispatch) builds the program,
runs `stand:up` in the compose runtime and the scenarios.
