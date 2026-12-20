# chain — degend (Go)

Cosmos SDK node and CLI of the testnet (P01: core and x/token, P02: x/amm and x/launchpad, P03: NFT and names). Tokens
have no value. Network parameters (name, bech32 prefix,
denom, chain IDs, coin type, gas price, app origins) come only from `packages/config/chain.json` through the
generated `app/params/zz_generated.go` (`pnpm codegen`); a test fails if Go code spells them as literals.

| Piece    | Version  | Notes                                                   |
| -------- | -------- | ------------------------------------------------------- |
| Go       | 1.26.11  | `go.mod`; an older Go downloads it (`GOTOOLCHAIN=auto`) |
| SDK      | v0.53.9  | depinject app config                                    |
| CometBFT | v0.38.27 |                                                         |
| ibc-go   | v10.7.0  | core + transfer (v1 and v2), 07-tendermint light client |
| x/nft    | v0.2.0   | `cosmossdk.io/x/nft`: NFT storage under x/nftlaunch     |

## Layout

```
app/                 app wiring, network genesis (01 §4), CORS, upgrades (app/upgrades/v0_2_0)
accounts/            protocol module accounts of 01 §2.5 (token, launchpad, amm, …, treasury, burn)
cmd/degend/          root command, init with network genesis, identity, config-templates,
                     genesis apply-allocations / validator-stake
x/token/             token registry and Token Addresses (01 §2.3, §6): keeper, msg/query servers, CLI
x/amm/               constant-product pools (01 §7): math, pools, liquidity, multi-hop swaps, invariants, CLI
x/launchpad/         bonding curves and graduation into x/amm (01 §8): curve math, salt search, invariants, CLI
x/nftlaunch/         NFT collections (01 §2.4, §10): phases, merkle allowlist, mint, reveal, admin mint,
                     soulbound ante decorator (ante/), JSON-spec CLI and offline merkle helpers
x/nftmarket/         NFT market (01 §11): escrowed listings, sweep, item and collection offers, expiry EndBlocker
x/names/             .degen names (01 §9): register, renew, grace, transfer, primary (reverse), records
invariants/          module invariants registry (replaces the deprecated x/crisis API; tests run it)
proto/degen/         protobufs (degen.{token,amm,launchpad,nftlaunch,nftmarket,names}.v1); third_party/ is vendored
config-templates/    reference config.toml, app.toml, app-archive.toml (kept in sync by a test)
scripts/             localnet.sh, smoke.sh, smoke-defi.sh, smoke-nft-names.sh, upgrade-test.sh, testnet-4val/,
                     genesis/ (allocations, TEST ONLY mnemonics)
testutil/apptesting/ in-process app for integration tests (time travel, invariant runner)
testutil/nfttest/    collection helpers shared by the NFT and names tests
internal/literals/   test: no hardcoded network parameters
```

## Run

```bash
make build                 # build/degend (static, CGO off)
make test                  # unit, property, integration, 600-block simulation, gas ceilings; checks vectors (ta, amm, launchpad, merkle), templates, literals
make lint                  # golangci-lint (pinned, installed into build/tools) + buf lint
make localnet              # one validator from scratch in ~/.degen (LOCALNET_HOME), ≈1 s blocks
make smoke                 # fresh localnet → create a token via CLI → REST checks (needs curl, jq)
make smoke-defi            # fresh localnet → curve coin → buy/sell → graduation → pool swaps → claim (curl, jq)
make smoke-nft-names       # fresh localnet → collection, mints, market, soulbound badge, names (80 checks, ~1 min)
make upgrade-test          # gov upgrade v0.2.0 under Cosmovisor on a throwaway localnet
make docker                # image degend:local (+ degend:sha-<short>, degend:vX.Y.Z on a release tag)
make testnet-4val          # 4 validators + 1 RPC node in docker; `make testnet-4val-faults` for fault checks
make proto                 # proto → Go (gogoproto + gateway) and TS (packages/proto-ts)
make vectors               # regenerate packages/config/vectors/{ta,amm,launchpad,merkle}.json
make config-templates      # regenerate config-templates/
make help                  # all targets
```

From the repo root `pnpm dev:stack` starts the same single-node localnet in docker (profile `chain`).
Step-by-step guide and error table: [SETUP.md](SETUP.md).

## Endpoints (localnet)

| Service      | Address                  |
| ------------ | ------------------------ |
| CometBFT RPC | `http://127.0.0.1:26657` |
| REST         | `http://127.0.0.1:1317`  |
| gRPC         | `127.0.0.1:9090`         |
| p2p          | `26656`                  |
| Prometheus   | `:26660`                 |

### x/token REST (gRPC-gateway)

| Route                                           | Returns                                                        |
| ----------------------------------------------- | -------------------------------------------------------------- |
| `GET /degen/token/v1/params`                    | `creation_fee`, `max_description_len`, `allowed_image_schemes` |
| `GET /degen/token/v1/tokens?pagination.*`       | all tokens in TA order                                         |
| `GET /degen/token/v1/tokens/{ta}`               | one token by Token Address                                     |
| `GET /degen/token/v1/tokens/{denom}`            | one token by denom (`t/{TA}` or `ibc/{HASH}`)                  |
| `GET /degen/token/v1/creators/{creator}/tokens` | tokens created by an address                                   |

`total_supply` in responses is read from x/bank. Standard bank metadata of every token is available at
`/cosmos/bank/v1beta1/denoms_metadata_by_query_string?denom=t/{TA}`.

### x/amm REST (gRPC-gateway)

| Route                                                                | Returns                                                    |
| -------------------------------------------------------------------- | ---------------------------------------------------------- |
| `GET /degen/amm/v1/params`                                           | fee tiers, protocol share, pool creation fee, max hops     |
| `GET /degen/amm/v1/pools?pagination.*`                               | all pools by id                                            |
| `GET /degen/amm/v1/pools/{pool_id}`                                  | one pool (404 if none)                                     |
| `GET /degen/amm/v1/pools_by_denom?denom=`                            | pools that trade a denom                                   |
| `GET /degen/amm/v1/pool_by_pair?denom_a=&denom_b=&fee_bps=`          | the pool of a pair and tier                                |
| `GET /degen/amm/v1/quote/exact_in?denom_in=&amount_in=&pool_ids=`    | amount out, route and per-hop fees (`pool_ids` once a hop) |
| `GET /degen/amm/v1/quote/exact_out?denom_out=&amount_out=&pool_ids=` | least amount in, input denom, route and per-hop fees       |

### x/launchpad REST (gRPC-gateway)

| Route                                               | Returns                                                   |
| --------------------------------------------------- | --------------------------------------------------------- |
| `GET /degen/launchpad/v1/params`                    | curve parameters, fees, required TA suffix, dev buy cap   |
| `GET /degen/launchpad/v1/curves?filter=`            | curves (`CURVE_FILTER_ALL`, `…_ACTIVE`, `…_COMPLETE`)     |
| `GET /degen/launchpad/v1/curves/{ta\|denom}`        | one curve and `progress_bps`                              |
| `GET /degen/launchpad/v1/creators/{creator}/curves` | curves launched by an address                             |
| `GET /degen/launchpad/v1/quote/buy?ta=&quote_in=`   | tokens out, spent, fees, refund, `completes`, state after |
| `GET /degen/launchpad/v1/quote/sell?ta=&tokens_in=` | quote out, gross, fees, state after                       |

Amounts in quote requests are integer strings in base units.

### x/nftlaunch, x/nftmarket, x/names REST

Full tables with response fields: 01 §9–§11.

| Route                                                                   | Returns                                          |
| ----------------------------------------------------------------------- | ------------------------------------------------ |
| `GET /degen/nftlaunch/v1/collections[/{address}]`                       | collections; one with `active_phase`, `revealed` |
| `GET /degen/nftlaunch/v1/creators/{creator}/collections`                | collections of a creator                         |
| `GET /degen/nftlaunch/v1/collections/{c}/phases/{i}/minted/{address}`   | mints of an address in a phase                   |
| `GET /degen/nftlaunch/v1/collections/{c}/tokens/{id}/uri`               | `token_uri` (placeholder before the reveal)      |
| `GET /degen/nftmarket/v1/collections/{c}/listings`                      | active listings, cheapest first                  |
| `GET /degen/nftmarket/v1/collections/{c}/nfts/{id}/listing` · `/offers` | listing / item offers of an NFT                  |
| `GET /degen/nftmarket/v1/collections/{c}/offers`                        | collection offers, highest first                 |
| `GET /degen/nftmarket/v1/{listings,offers}/{id}`                        | one listing / offer                              |
| `GET /degen/nftmarket/v1/sellers/{a}/listings` · `/bidders/{a}/offers`  | by seller / bidder                               |
| `GET /degen/names/v1/names/{name}`                                      | resolve (`anon` or `anon.degen`), status         |
| `GET /degen/names/v1/reverse/{address}`                                 | primary name                                     |
| `GET /degen/names/v1/owners/{owner}/names`                              | active and in-grace names of an owner            |
| `GET /degen/names/v1/price/{name}/{years}`                              | price and availability                           |

NFT ownership and classes come from x/nft itself: `/cosmos/nft/v1beta1/owner/{class_id}/{id}`,
`/cosmos/nft/v1beta1/classes/{class_id}`, `/cosmos/nft/v1beta1/nfts?class_id=…&owner=…`.

### CLI

```bash
degend tx token create PEPE "Pepe" 6 1000000000000 --from alice [--salt <hex32>] [--mintable] \
  [--description … --image-uri … --image-sha256 … --x … --telegram … --website …]
degend tx token update-metadata <ta> --description … --from alice
degend tx token renounce-admin <ta> metadata|mint --from alice
degend tx token mint <ta> <amount> [--recipient <addr>] --from alice
degend tx token burn <ta> <amount> --from alice
degend q token show <ta|denom>
degend q token list
degend q token by-creator <address>
degend q token derive-ta <creator> <salt-hex>      # offline: TA, denom and TA hex
degend identity [--network local|devnet|testnet] [--format env|json]

# x/launchpad: create searches a salt whose TA ends with required_ta_suffix
degend tx launchpad create PUMP "Pump coin" --dev-buy <udegen> [--min-tokens-out N] [--salt <hex32>] \
  [--description … --image-uri … --x … --telegram … --website …] --from alice
degend tx launchpad buy <ta> <quote-in> <min-tokens-out> --from bob
degend tx launchpad sell <ta> <tokens-in> <min-quote-out> --from bob
degend tx launchpad claim-creator-fees <ta> --from alice
degend q launchpad curve <ta|denom>
degend q launchpad curves | by-creator <address> | quote-buy <ta> <quote-in> | quote-sell <ta> <tokens-in>

# x/amm
degend tx amm create-pool <coin-a> <coin-b> <fee-bps> --from alice
degend tx amm add <pool-id> <max-amount0> <max-amount1> <min-shares> --from alice
degend tx amm remove <pool-id> <shares> <min-amount0> <min-amount1> --from alice
degend tx amm swap-in <coin-in> <min-out> --route <pool-id>:<denom-out>[,…] --from bob
degend tx amm swap-out <coin-out> <max-in> --route <pool-id>:<denom-out>[,…] --from bob
degend q amm pool <id> | pools | pools-by-denom <denom> | pool-by-pair <a> <b> <fee-bps>
degend q amm quote-in <denom-in> <amount-in> <pool-id>… | quote-out <denom-out> <amount-out> <pool-id>…

# NFT collections (collection.json: symbol, name, URIs, max_supply, royalty, phases with RFC 3339 times)
degend q nftlaunch derive-address <creator> <salt-hex>      # offline Collection Address
degend q nftlaunch merkle-root allowlist.txt                # offline, one bech32 address per line
degend q nftlaunch merkle-proof allowlist.txt <address>
degend tx nftlaunch create-collection collection.json [--salt <hex32>] --from alice
degend tx nftlaunch mint <collection> <phase-index> <quantity> [--allowlist allowlist.txt | --proof hex,…] --from bob
degend tx nftlaunch admin-mint <collection> <recipient>... --from alice
degend tx nftlaunch reveal <collection> ipfs://…/ --from alice     # also: freeze-metadata, withdraw-proceeds, update-phases
degend q nftlaunch collection <collection>                  # also: collections, by-creator, minted-by, token-uri

# NFT market (prices in base units)
degend tx nftmarket list <collection> <nft-id> <price> [--expires-at RFC3339] --from bob
degend tx nftmarket buy <max-total> <listing-id>... --from alice
degend tx nftmarket make-collection-offer <collection> <price-per-item> <quantity> --from alice
degend tx nftmarket accept-collection-offer <offer-id> <nft-id> --from bob   # also: make-offer, accept-offer, cancel-*
degend q nftmarket listings <collection>                   # also: listing, offers-by-nft, collection-offers, …

# Names
degend tx names register anon 1 --from alice               # also: renew, transfer, set-primary
degend tx names set-records anon --x https://x.com/anon --avatar nft:<collection>/<id> --from alice
degend q names resolve anon.degen                           # also: reverse, by-owner, price

# Emergency stop (x/circuit, 01 §5; procedure: infra/runbooks/module-vulnerability.md)
degend circuit-msgs                                         # the Msg type URLs a breaker may disable
degend genesis set-circuit-breaker <address>                # grant them in a new genesis
degend tx circuit disable <type-url>... --from breaker      # also: reset; authorize (gov)
degend q circuit disabled-list                              # also: accounts, account <address>

# Public RPC guard (P04 proxy role runs it behind nginx on RPC nodes)
degend rpc-guard --listen 127.0.0.1:26670 --upstream http://127.0.0.1:26657
```

## Tests (P02)

| What                    | Where                                                   | Notes                                                        |
| ----------------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| Pure math, unit         | `x/amm/types`, `x/launchpad/types`                      | formulas of 01 §7–§8, rounding, overflow, params validation  |
| Property (rapid)        | `*_property_test.go`                                    | k never decreases, no round-trip profit, solvency, cut       |
| Vectors                 | `vectors_test.go` → `packages/config/vectors/*.json`    | compared on every run, rewritten by `make vectors`           |
| Keeper                  | `x/amm/keeper`, `x/launchpad/keeper`                    | balances, events, errors, queries, genesis, invariants       |
| Integration (signed tx) | `app/defi_integration_test.go`                          | dev buy → 50 traders → graduation → swaps → claim, to 1 unit |
| Simulation              | `app/defi_sim_test.go`                                  | 600 blocks of random msgs, invariants after every block      |
| Gas                     | `app/defi_gas_test.go`                                  | gas per message vs. ceilings (DECISIONS.md, P02)             |
| Go ↔ TS wire            | `wire_test.go` + `packages/proto-ts/test/proto.test.ts` | same golden bytes for `MsgSwapExactIn` and `MsgCreate`       |

The simulation takes `-defi.seed=<n>` and `-defi.blocks=<n>` (≥ 500):
`go test ./app -run TestDeFiSimulation -defi.seed=7 -defi.blocks=3000 -v`.

## Configuration

`degend init` writes the node defaults of P01 §2 (timeout_commit 800 ms, mempool 10 000 txs / 256 MB, kv tx
index, Prometheus, pruning 100 000 / 10, snapshots every 1000 blocks). Browser access to REST is limited by the
`[cors] allowed-origins` section of `app.toml` (default: every app origin from `chain.json`); CometBFT RPC uses the
same list in `rpc.cors_allowed_origins`.

## Env

The node itself reads no env vars. Scripts accept optional overrides, all listed with empty values in
[.env.example](.env.example).

## Keys

`scripts/genesis/test-mnemonics.env` holds **public TEST ONLY** mnemonics for localnet and the docker testnet.
Never use them anywhere else. Validator keys of the 4-validator testnet are random and stay in its docker volume.
