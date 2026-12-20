# SETUP — the `degend` chain (P01, P02)

How to build a node, start a local network and a 4-validator testnet, and run an upgrade. General machine setup is in
the root [SETUP.md](../SETUP.md).

## 1. What you need

| What             | Version            | Why                                                                                             |
| ---------------- | ------------------ | ----------------------------------------------------------------------------------------------- |
| Go               | 1.26.11 or newer   | building. With an older Go and `GOTOOLCHAIN=auto` (the default) the right version is downloaded |
| make, curl, jq   | any                | Makefile, `smoke.sh`, `upgrade-test.sh`                                                         |
| Docker + compose | compose v2.24+     | the image, `pnpm dev:stack`, the 4-validator testnet                                            |
| pnpm             | from the repo root | `buf` and `ts-proto` for `make proto` / `make lint` (installed by `pnpm i`)                     |

golangci-lint and Cosmovisor need no install: `make lint` and `make upgrade-test` build the pinned versions in
`chain/build/tools`.

## 2. Build

```bash
make -C chain build          # chain/build/degend, a static binary (CGO off)
chain/build/degend version --long
make -C chain test           # unit and integration tests, checks of ta.json and config templates
make -C chain lint
make -C chain docker         # images degend:local and degend:sha-<short>; on a vX.Y.Z tag also degend:vX.Y.Z
```

The binary version comes from git: on a clean `vX.Y.Z` tag it is `vX.Y.Z`, otherwise `0.0.0-dev+<sha>`.

## 3. Localnet (a single node)

```bash
make -C chain localnet       # wipes ~/.degen, creates genesis and starts the node
```

- The home folder is `~/.degen` (override with `LOCALNET_HOME`). The script wipes only a folder it created itself
  (it holds a `.localnet` marker); it will not touch someone else's `~/.degen`.
- The keys `validator`, `alice`, `bob`, `faucet`, `treasury-op` are restored from the **public TEST ONLY** mnemonics in
  `chain/scripts/genesis/test-mnemonics.env`. Never use them anywhere else.
- Genesis: the 01 §4 parameters and allocations from `chain/scripts/genesis/allocations.json` (1,000,000,000 DEGEN; the rounding
  remainder goes to treasury). The validator stakes its share minus 1000 DEGEN for fees.
- Blocks roughly every 0.8–1 s. RPC `127.0.0.1:26657`, REST `127.0.0.1:1317`, gRPC `127.0.0.1:9090`.
- Restart without losing state: `make -C chain localnet-start`.

The same node in docker starts from the root with `pnpm dev:stack` (the `chain` profile). State lives in the
`degend-data` volume; `pnpm dev:stack:reset` creates genesis anew.

Checking tokens by hand:

```bash
D=chain/build/degend
$D tx token create PEPE "Pepe" 6 1000000000000 --from alice --keyring-backend test \
  --gas auto --gas-adjustment 1.5 --gas-prices "$($D identity --format json | jq -r .DEGEN_MIN_GAS_PRICES)" -y
# TA and denom are printed before sending; then:
curl -s http://127.0.0.1:1317/degen/token/v1/tokens/<TA> | jq
$D q token show <TA>
```

The same, automated (24 checks, including bank metadata, the fee to treasury, a rejected transfer to a TA and CORS):

```bash
make -C chain smoke
```

Checking the launchpad and AMM by hand (TEST ONLY localnet keys):

```bash
D=chain/build/degend; GP=$($D identity --format json | jq -r .DEGEN_MIN_GAS_PRICES)
TX="--keyring-backend test --gas auto --gas-adjustment 1.5 --gas-prices $GP -y"
# The CLI picks a salt for the TA suffix (`dgn`) by itself, this takes a few seconds; dev buy is in udegen
$D tx launchpad create PUMP "Pump coin" --dev-buy 100000000 --from alice $TX
$D q launchpad by-creator $($D keys show alice -a --keyring-backend test)   # TA of the new curve
$D q launchpad quote-buy <TA> 500000000                                     # how many tokens you get
$D tx launchpad buy <TA> 500000000 <min-tokens-out> --from bob $TX
$D tx launchpad buy <TA> 20000000000 0 --from bob $TX                       # up to graduation, the remainder is refunded
$D q launchpad curve <TA>                                                   # complete: true, graduated_pool_id
$D tx amm swap-in 1000000000t/<TA> 1 --route <pool-id>:udegen --from bob $TX
$D tx launchpad claim-creator-fees <TA> --from alice $TX
```

Automated (38 checks: TA suffix, quotes, trimming of the last buy, the pool and burned LP, swaps, claim,
event fields in `block_results` per 01 §13):

```bash
make -C chain smoke-defi
```

## 4. 4-validator testnet in docker

```bash
make -C chain testnet-4val          # builds the image, creates genesis, starts val0..val3 and rpc
chain/scripts/testnet-4val/testnet.sh status
make -C chain testnet-4val-faults   # failure scenario
make -C chain testnet-4val-down     # stop and delete data
```

Host ports (127.0.0.1 only): the RPC node has RPC `36657`, REST `31317`, gRPC `39090`; validators have RPC
`36650`–`36653`. Validator keys are random and live in a docker volume.

**Expected behavior.** The four validators have equal weight; a block needs more than 2/3 of the votes.

| Online       | Vote share | What happens                                                    |
| ------------ | ---------- | --------------------------------------------------------------- |
| 4 of 4       | 100%       | blocks are produced                                             |
| 3 of 4       | 75% > 2/3  | blocks are produced, the stopped validator misses signatures    |
| 2 of 4       | 50% < 2/3  | **the network halts** (this is normal, no data is lost)         |
| 3 of 4 again | 75%        | blocks resume from the same height, the lagging node catches up |

`testnet-4val-faults` checks all of this automatically. Run of 2026-12-08: with `val3` stopped the height kept growing, with
`val2` stopped it stayed at 23 for 15 s, after `val2` started it moved on, and `val3` caught up with the RPC node.

A validator that misses more than 50% of a 10,000-block window (about 70 minutes of downtime) is jailed for
10 minutes and loses 0.01% of its stake. To come back: `degend tx slashing unjail --from <validator key>`.

## 5. Upgrade (proposal → vote → Cosmovisor)

The procedure for testnet. Rehearse it locally end to end: `make -C chain upgrade-test`.

1. **Code.** A new handler is a folder `chain/app/upgrades/vX_Y_Z/` modeled on `v0_2_0` (plan name, migrations, new
   stores in `StoreUpgrades`). Registration is in `chain/app/upgrades_list.go`. Each module's migrations are covered
   by tests (01 §15). Release: a `vX.Y.Z` tag, the binary from `make -C chain build` or the image from `make -C chain docker`.
2. **Cosmovisor on every node** (once):

   ```bash
   go install cosmossdk.io/tools/cosmovisor/cmd/cosmovisor@v1.7.3
   export DAEMON_NAME=degend DAEMON_HOME=$HOME/.degen DAEMON_RESTART_AFTER_UPGRADE=true \
     DAEMON_ALLOW_DOWNLOAD_BINARIES=false
   cosmovisor init /path/to/current/degend
   cosmovisor run start          # instead of degend start (the systemd unit is in P04)
   ```

3. **The new binary in advance:** `cosmovisor add-upgrade vX.Y.Z /path/to/new/degend` puts it into
   `$DAEMON_HOME/cosmovisor/upgrades/vX.Y.Z/bin/`.
4. **Proposal.** Pick the height with a margin: voting lasts 1 hour (≈ 3600–4500 blocks). Example `proposal.json`
   (gov address: `degend q auth module-account gov`):

   ```json
   {
     "messages": [
       {
         "@type": "/cosmos.upgrade.v1beta1.MsgSoftwareUpgrade",
         "authority": "<gov module address>",
         "plan": { "name": "vX.Y.Z", "height": "<height>", "info": "<release link>" }
       }
     ],
     "deposit": "1000000000udegen",
     "title": "Upgrade to vX.Y.Z",
     "summary": "What changes and where to get the binary"
   }
   ```

   ```bash
   degend tx gov submit-proposal proposal.json --from <key> --gas auto --gas-adjustment 1.5 --gas-prices <min> -y
   ```

   The deposit is `min_deposit` from `degend q gov params` (1000 DEGEN); use your own denom from `degend identity`.

5. **Vote:** `degend tx gov vote <id> yes --from <validator key> …`. Status: `degend q gov proposal <id>`.
6. **Upgrade height.** The old binary stops with `UPGRADE "vX.Y.Z" NEEDED at height …`, Cosmovisor
   switches `current` to the new binary and restarts the node, and the handler runs the migrations.
7. **Check:** `degend q upgrade applied vX.Y.Z` returns the height, blocks are produced.

If the new binary does not start, the validators agree and restart the old one with
`--unsafe-skip-upgrades <height>`, then submit a fixed plan in a new proposal.

Why the rehearsal uses two binaries: `make build-pre-upgrade` builds a node with the `pre_v0_2_0` tag, where the v0.2.0 handler is not
registered, i.e. exactly the "binary before the upgrade".

## 6. Devnet / testnet genesis

1. In `allocations.json` replace `"key": …` with `"address": "<bech32>"` (faucet, campaign, team); validators
   stay `{"validators": true}`.
2. Coordinator: `degend init <moniker> --chain-id <id>`, then
   `degend genesis apply-allocations allocations.json --validator <address1> --validator <address2> …`; the command prints
   a table and checks that the sum equals `totalSupply` to the unit.
3. Each validator runs `degend genesis gentx` with its share (`degend genesis validator-stake allocations.json
--validators N`) minus a margin for fees and sends the gentx file.
4. Coordinator: `degend genesis collect-gentxs`, `degend genesis validate-genesis`, distributes `genesis.json`.
   An example of the whole process is `chain/scripts/testnet-4val/setup.sh`. Production nodes, seeds and state sync are P04.

## 7. CORS for apps

REST answers a browser only from an origin in the `[cors] allowed-origins` section of `app.toml`. By default it holds every app
URL from `chain.json` (localhost ports, devnet, testnet). CometBFT RPC uses the same list in
`rpc.cors_allowed_origins` (`config.toml`). Your own list:
`degend config set app cors.allowed-origins '["https://my.app.example"]'` (the list is replaced as a whole) or edit the
files. `api.enabled-unsafe-cors = true` opens REST to everyone: for debugging only.

Reference node configs are in `chain/config-templates/` (`app.toml` for a regular pruning node, `app-archive.toml` for
an archive node). Refresh them with `make -C chain config-templates`.

## 8. Rebrand

Public values (name, domain, prefix, denom, chain ID, coin type) change only in
`packages/config/chain.json` → `pnpm codegen` → `make -C chain build` → a new genesis. The Go module, the proto packages
`degen.*.v1` and the `degend` binary are the internal code name; they stay.

## 9. Error → cause

| Error                                                                     | Cause and what to do                                                                                                            |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `go: go.mod requires go >= 1.26.11 (running go 1.2x; GOTOOLCHAIN=local)`  | Go is older than 1.26.11 and auto-download is off. Remove `GOTOOLCHAIN=local` or install Go 1.26.11+                            |
| `refusing to wipe …/.degen: it was not created by localnet.sh`            | The folder holds someone else's node. Set `LOCALNET_HOME=/other/folder` or delete the folder yourself                           |
| `degend not found: run 'make -C chain build'`                             | The binary is not built or `DEGEND` points elsewhere                                                                            |
| `something already listens on http://127.0.0.1:26657`                     | `smoke`/`upgrade-test` need a free port: stop localnet or run `pnpm dev:stack:down`                                             |
| `listen tcp 127.0.0.1:26657: bind: address already in use`                | Another node is already running (localnet, `pnpm dev:stack`)                                                                    |
| tx `code 14`, codespace `token` (`ErrSendToTA`)                           | A transfer to a token address (TA). A TA has no key and the coins would be lost, so the chain refuses. Send to a wallet address |
| tx `code 2`, codespace `token` (`ErrTaExists`)                            | This TA already exists: same creator and same salt. Without `--salt` the CLI picks a random one                                 |
| tx `code 3` / `4` / `5`, codespace `token`                                | Invalid symbol (`^[A-Z0-9]{1,10}$`), name (1–32 characters, no control/bidi/zero-width) or metadata                             |
| tx `code 8`, codespace `token` (`ErrNotMintable`)                         | Mint on a fixed-supply token or after the mint rights were renounced                                                            |
| tx `code 7`, codespace `token` (`ErrUnauthorized`)                        | The signer is not the metadata admin / mint admin, or the rights were already revoked                                           |
| `insufficient funds` when creating a token                                | You need `creation_fee` (10 DEGEN) plus gas                                                                                     |
| tx `code 2`, codespace `launchpad` or `amm` (`ErrSlippage`)               | The price moved past `min_tokens_out` / `min_quote_out` / `min_amount_out`. Get a fresh quote (`quote-*`)                       |
| tx `code 3`, codespace `launchpad` (`ErrCurveComplete`)                   | The curve has already graduated into a pool. Trade via `degend tx amm swap-in/swap-out` with `graduated_pool_id`                |
| tx `code 5`, codespace `launchpad` (`ErrTaSuffix`)                        | The TA does not end with `required_ta_suffix`. Do not pass `--salt`: the CLI picks it by itself                                 |
| tx `code 8`, codespace `launchpad` (`ErrDevBuyTooLarge`)                  | Dev buy is over 10% of the curve (about 242 DEGEN with defaults). Lower `--dev-buy`                                             |
| tx `code 7`, codespace `launchpad` (`ErrInsufficientLiquidity`)           | You are selling more than the curve has sold so far                                                                             |
| tx `code 11`, codespace `amm` (`ErrDenomOnCurve`)                         | A pool with a token that is still on the curve cannot be created: wait for graduation                                           |
| tx `code 5` / `6`, codespace `amm`                                        | A pool for this pair and tier already exists (`ErrPoolExists`) or the tier is not in `allowed_fee_tiers` (`ErrInvalidFeeTier`)  |
| tx `code 7`, codespace `amm` (`ErrInvalidRoute`)                          | The route is longer than `max_hops`, a pool repeats, or `denom_out` is not the other side of the pool                           |
| `account sequence mismatch` (`code 32`)                                   | Two transactions in a row in one block. Wait for a block or pass `--sequence`                                                   |
| `out of gas` (`code 11`)                                                  | Use `--gas auto --gas-adjustment 1.5`                                                                                           |
| `insufficient fee` (`code 13`)                                            | The gas price is below the node minimum: take `--gas-prices` from `degend identity` (`DEGEN_MIN_GAS_PRICES`)                    |
| The node stopped with `UPGRADE "v…" NEEDED at height …`                   | The upgrade height was reached but Cosmovisor / the new binary is not ready. Install the new binary and start it                |
| `wrong Block.Header.AppHash` after an upgrade                             | Nodes run different binary versions. All validators must switch at the plan height                                              |
| 4-val: the height does not grow                                           | Less than 2/3 of the votes online (2 of 4). Start the stopped nodes (`docker compose … start valN`)                             |
| `image degend:local not found: run 'make -C chain docker' first`          | The 4-val image is not built                                                                                                    |
| Browser: `blocked by CORS policy` on REST                                 | The app origin is not in `[cors] allowed-origins` (`app.toml`) or RPC `cors_allowed_origins`                                    |
| `buf: No such file or directory` in `make proto` / `make lint`            | `pnpm i` was not run at the root: `buf` is installed in `packages/proto-ts`                                                     |
| golangci-lint: `Go language version … lower than the targeted Go version` | The system golangci-lint was built with an old Go. `make lint` uses its own pinned build from `chain/build/tools`               |
| `double sign` / validator tombstoned                                      | One validator key ran on two machines. Never do this: a key lives on one node                                                   |
