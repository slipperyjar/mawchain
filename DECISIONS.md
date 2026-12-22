# DECISIONS

Format: "**decision** — why", with the block ID. New entries go on top within a block; blocks are in execution order.

## P00 · Monorepo, config, localnet — 2026-12-08

### Versions (checked 2026-12-08)

| What                       | Version                                                                           | Source / notes                                                        |
| -------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Node.js                    | 22 LTS (tested on 22.23.5)                                                        | `.nvmrc` = `22`, `engines` `>=22.12.0 <23`                            |
| pnpm                       | 12.26.0                                                                           | `packageManager`; npm dist-tag `latest`                               |
| Turborepo                  | 2.11.14                                                                           |                                                                       |
| TypeScript                 | 5.9.3                                                                             | latest 5.x                                                            |
| ESLint / typescript-eslint | 10.16.0 / 8.74.0                                                                  | flat config                                                           |
| Prettier                   | 3.10.2                                                                            |                                                                       |
| Vitest                     | 5.1.2                                                                             |                                                                       |
| tsx                        | 4.23.15                                                                           | running TS scripts                                                    |
| Playwright                 | 1.65.2                                                                            |                                                                       |
| ajv                        | 8.20.0                                                                            | JSON Schema draft 2020-12                                             |
| postgres.js                | 4.2.0                                                                             | localnet health probe                                                 |
| Go                         | 1.27.4 (latest stable)                                                            | P00 needs it only to build `chain/app/params`                         |
| Docker images              | `postgres:16`, `redis:7`                                                          | tags from 00 §4                                                       |
| GitHub Actions             | checkout@v6, setup-node@v6, setup-go@v6, pnpm/action-setup@v6, upload-artifact@v4 | `ci.yml` was green on GitHub; `e2e.yml` is **UNVERIFIED**, manual run |

For reference for P01 (not fixed, P01 decides): Cosmos SDK v0.55.2 (latest release, 2026-11-20, go.mod has
`go 1.26.11`), Ignite CLI v29.10.1, ibc-go v11.2.0 and v10.7.0, CometBFT v1.0.1. 00 §4 targets SDK v0.53.x;
Ignite v29 compatibility with v0.55 is **UNVERIFIED**.

### Decisions

- **Node 22, not 24/26** — this is fixed in 00 §4 and P00. Node 22 is in maintenance LTS until 2027-04-30 (the Active LTS
  lines now are 24 and 26). Moving to 24 is a separate decision before M4.
- **TypeScript 5.9, not 7.0** — P00 requires 5.x, and typescript-eslint 8.74 supports only TS < 6.1.
- **pnpm 12 with default policies** — packages younger than a day (`minimumReleaseAge`) are not installed: we pin versions older than
  a day (typescript-eslint 8.74.0, eslint-config-prettier 10.1.9) instead of adding exclusions. Dependency build scripts run
  only via the `allowBuilds` allowlist in `pnpm-workspace.yaml` (now `esbuild`).
- **Install pnpm through corepack or `npm i -g pnpm@12`** — if pnpm 10 switches itself to 12, the binary sometimes
  stays a sh script without a shebang, and Turborepo fails with `Exec format error (os error 8)` (see SETUP.md).
- **Internal packages without a build step: `exports` point at `src/*.ts`** — Vite, Vitest, tsx and Playwright read TS
  directly, so there is no `dist` drift. Services (P06) will need a bundler for Docker; that is decided there.
- **Relative imports with `.ts` (`allowImportingTsExtensions`) in config and localnet** — works in tsx, Vite and
  Node's native type stripping. In `@degen/types` the import is `./api` without an extension, as in the 02 TS blocks.
- **Generated files are committed** — apps and Go build without running codegen; CI fails if there is a diff after
  `pnpm codegen`.
- **Codegen also writes `infra/localnet/chain.env`** — docker compose gets the chain ID, prefix and denom from
  `chain.json`, with nothing hardcoded in compose.
- **Besides what P00 lists, `generated.ts` has `KEPLR_CHAIN_INFO[env]`, `ENDPOINTS[env].rpcWs/apiWs`,
  `HD_PATH_TEMPLATE`, `GAS_PRICE`** — the SDK (P05) takes chain info for any network; `apps/hub/public/chain-info.json` is
  only the public testnet (01 §16).
- **gasPriceStep in chain info: low = `gasPrice`, average = 2.5×, high = 4×** — the usual Cosmos wallet ladder.
  Computed with exact decimal arithmetic on BigInt; numbers appear only in the final JSON, as the Keplr format requires.
- **App URLs: hub on the apex, the rest on `{app}.{domain}`; devnet uses `devnet.{domain}` and `{app}.devnet.{domain}`**
  — mirrors the chain endpoint scheme from 01 §1; the spec had no rule for devnet apps.
- **`getEnv()`: Vite `MODE` → env; `production` → `testnet`; `development`/`test`/nothing → `DEGEN_ENV` or `local`;
  an unknown value is an error** — a typo in the mode must not silently point an app at someone else's network.
- **Package names: apps are `@degen/<folder>`, services `@degen/service-<folder>`, localnet `@degen/localnet`** —
  `pnpm --filter hub` works by the short name, and `apps/faucet` and `services/faucet` do not clash.
- **`fetch` is banned in `apps/**` (except `apps/**/netlify/functions/**`) via `no-restricted-globals` +
  `no-restricted-properties`** — catches `fetch(…)`, `window/globalThis/self.fetch` and passing a reference to `fetch`.
  Covered by the `tests/eslint.test.ts` test.
- **Root `tests/` and `scripts/`** — the ESLint rule and the repo layout belong to no package. A small
  deviation from the 00 §5 tree.
- **`@degen/types` 0.1.0: the TS block `ws.ts` added to 02 §4** — 02 described the WS protocol only with JSON examples and
  a channel table, while P00 asks to copy `ws.ts` "verbatim". A formalization with no behavior change, an entry in 02 §13,
  affects P05, P06, P13. The `verbatim.test.ts` test checks the files against the TS blocks of 02 §2, §4, §5.
- **`vectors/README.md` is a machine-readable table, and `vectors:check` checks it against 04-roadmap §3** — a file is required
  only once its generator block is marked ✅. `bridge.json` is generated by P14 (x/bridge lives there), although P00 mentions "P01–P03 and
  P05". The `launchpad`, `merkle`, `adr036`, `bridge` formats are drafts; the generator block fixes the exact field set.
- **Localnet: a profile turns on by itself once its Dockerfile appears (`chain` → P01, `data` → P06)** — `pnpm
dev:stack` needs no manual setup as the repo grows; override with `DEV_STACK_PROFILES`.
- **Health: `docker compose up --wait` + probes from the host (RPC `/status`, `GET :8080/v1/status`, Postgres, Redis)** —
  we check not only the container but also the port forwarding and that the `degen_indexer` DB was created.
- **Localnet ports listen on 127.0.0.1 only; the Postgres password is `degen` by default** — this is a local dev DB, not
  a secret; override it in `infra/localnet/.env`.
- **The `degend` image contract for P01 is written in `infra/localnet/README.md`** — home `/home/degen/.degen`, genesis
  initialization on an empty volume from `DEGEN_*`, a HEALTHCHECK over RPC. That is why `dev:stack:reset` (deleting volumes) recreates
  genesis.
- **E2E lives in `infra/localnet/e2e`** — it now checks the localnet services (Postgres, Redis; RPC/REST and API
  turn on together with their profiles). Browser tests of apps are added as the apps appear.
- **Dev ports are the 00 §6 contract** — every app's `dev` script binds the port `chain.json` gives it. Codegen also wrote
  per-app editor preview configs until 2026-12-20, when they were removed at the owner's request (no assistant-specific
  files in the repository).
- **The Go `params` test timeout is 120 s** — the first CI failed: on a clean runner `go vet` + `go build` with a cold
  cache did not fit into Vitest's default 5 s.
- **The repository is `slipperyjar/mawchain` (public), branch `main`; the commit author is `slipperyjar`
  (`210299795+slipperyjar@users.noreply.github.com`)** — this way GitHub credits the owner's account, and
  the real email never gets into the history. Later blocks arrive as PRs to this repo. Until 2026-12-20 the code
  lived in an earlier repository; see "Fresh repository" at the end of this file.

## P01 · Chain core + x/token — 2026-12-08

### Versions (checked 2026-12-08)

| What          | Version                                | Source / notes                                                                                              |
| ------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Cosmos SDK    | v0.53.9                                | the latest patch of the 0.53 line; v0.55.2 was not taken (see decisions)                                    |
| CometBFT      | v0.38.27                               | the line SDK 0.53 is built with                                                                             |
| ibc-go        | v10.7.0                                | v10 is the line for SDK 0.53 (v11 is for 0.55)                                                              |
| Go            | 1.26.11 (`go.mod`)                     | the dependencies need 1.25; Go 1.27.4 is the current stable, **UNVERIFIED** with the chain                  |
| Ignite CLI    | v29.10.1                               | a one-off scaffold only (`ignite scaffold chain --address-prefix degen --no-module`), not needed for builds |
| golangci-lint | v2.15.0                                | pinned in `chain/Makefile`, installed into `chain/build/tools/`                                             |
| Cosmovisor    | v1.7.3                                 | pinned in `chain/Makefile`; only `upgrade-test` and the P04 nodes need it                                   |
| buf           | 1.76.0                                 | npm `@bufbuild/buf`, no BSR                                                                                 |
| ts-proto      | 2.24.2                                 | `@degen/proto-ts`                                                                                           |
| Base images   | `golang:1.26.11-alpine`, `alpine:3.25` | `chain/Dockerfile`                                                                                          |

CI on GitHub was green (jobs `chain` and `chain-docker`). Go 1.27 with the chain is **UNVERIFIED**.

### Default node parameters

- CometBFT: `timeout_commit` 800 ms and `timeout_propose` 1 s (TUNE, blocks about 1 s), empty blocks on, a mempool of
  10 000 tx / 256 MB, the `kv` indexer, Prometheus on `:26660`, RPC CORS is `params.AppOrigins`.
- app.toml: `minimum-gas-prices` from `chain.json`, pruning `custom` (keep 100 000 heights, interval 10), state sync
  snapshots every 1000 blocks (keep 2), API, gRPC and gRPC-web on, `enabled-unsafe-cors = false`. For an
  archive node there is a separate `app-archive.toml` template (pruning `nothing`).

### Decisions

- **Cosmos SDK v0.53.9, not v0.55.2** — 00 §4 targets 0.53.x; Ignite v29 scaffolds 0.53; ibc-go v10 and
  CometBFT 0.38 are a proven combination with many live networks. Moving to 0.55 is a separate upgrade after M2.
- **Ignite scaffold only as the starting layout** — after the scaffold the code was raised to 0.53.9 and rewritten for 01: depinject
  in `app_config.go`, our own CLI commands. Build, proto and tests go through `make` and `buf` without Ignite, so we do not depend on
  its releases.
- **Go 1.26.11 in `go.mod`** — the minimum version that links all dependencies (sonic v1.15 from `replace`), and
  there is an official `golang:1.26.11-alpine` image. With an older Go, `GOTOOLCHAIN=auto` downloads the right version.
- **No x/params, ICA or solomachine** — module parameters live in the modules themselves (`MsgUpdateParams`, authority = gov);
  01 does not require ICA or solomachine, and every extra module is attack surface.
- **Unordered transactions are off (the SDK 0.53 default)** — wallets and the SDK (P05) work with sequences; turning them on makes
  sense together with the P18 bots, if needed.
- **All module accounts from 01 §2.5 are registered already in P01, even if the module comes later** — the addresses of
  `launchpad`, `amm`, `bridge` and the others are stable from genesis, and `TestModuleAccountsMatchSpec` checks the list against
  the 01 §2.5 table.
- **All module accounts except `gov` are blocked for MsgSend and IBC transfer** — funds reach a module only
  through its messages; `gov` is open, as in the ibc-go simapp
  (proposal deposits).
- **`treasury` has no spend message** — 01 says "spent through gov", but no module in 01 §6 provides such a message,
  and MsgSend is blocked. Logged in the roadmap as a proposal for P02 or P19 (`MsgSpendTreasury`, authority =
  gov); P01 itself does not extend the contract.
- **Token metadata is duplicated in x/bank (`DenomMetadata`, display unit = symbol with exponent = decimals)** —
  Cosmos wallets and explorers show the token without knowing about x/token.
- **`MaxSupply` = 2^128 − 1 base units** — headroom for 18 decimals while the product of AMM reserves still fits into
  `sdk.Int` (256 bits), so P02 does not need an overflow check on every operation.
- **Social links are https only with a host allowlist (`x.com`/`twitter.com`, `t.me`)** — a link on a token card
  cannot lead to a phishing domain posing as X or Telegram; the website can be any https URL without userinfo.
- **`allowed_image_schemes` can be changed through gov only within `SafeImageSchemes` = `https`, `ipfs`, `ar`** — even
  a mistaken proposal cannot let `javascript:` or `data:` through.
- **x/mint `BlocksPerYear` = 31 557 600** — blocks of about 1 s (365.25 days); the 01 §4 inflation is computed from this
  value.
- **Expedited min deposit = 5000 DEGEN** — 01 §4 does not set it, and gov requires it to be larger than the regular deposit.
- **The rounding remainder of genesis allocations goes to `treasury`** — the allocation sum matches to the unit, and nobody
  gets "extra" base units.
- **An x/bank send restriction rejects transfers to a registered TA (`ErrSendToTA`)** — a TA is a token address
  with no key, and funds sent there would be burned. The restriction covers MsgSend, MultiSend, IBC and modules.
- **`CreateTokenFor` in the keeper API has `RecipientModule`** — the launchpad (P02) and the bridge (P14) mint supply into their
  blocked module account through a mint to a module account; user messages still cannot name a
  module as the recipient.
- **The app.toml `[cors] allowed-origins` section instead of our own network name** — the network name cannot be hardcoded
  (`literals_test.go`), and `[cors]` survives a rebrand. The default is `params.AppOrigins` from `chain.json`.
- **The upgrade is tested with a binary built with the `pre_v0_2_0` tag** — the same code without the `v0.2.0` handler plays the
  "old" version; `make upgrade-test` runs the proposal, Cosmovisor switches the binary, the plan is applied.
- **`degend identity`** — shell scripts (localnet, testnet-4val, smoke, upgrade-test) take the chain-id, denom and prefix
  from the binary rather than from literals.
- **A static build (`CGO_ENABLED=0`) without Ledger support** — the image has no glibc and is minimal; hardware wallets
  are in the backlog (04 §5).
- **Docker uses `chain/vendor/` if present** — in environments without access to a module proxy the image builds after
  `go mod vendor`; `vendor/` is not committed, and CI downloads modules as usual.
- **The 4-validator testnet is docker compose with a volume per node** — it runs 4 nodes on one machine and
  checks BFT: 3 of 4 keep going, 2 of 4 halt, and a node catches up after it returns.
- **Publishing the `degend` image to a registry is postponed to P04** — CI in P01 only builds the image and runs
  `degend version`; `make docker` already sets the `local`, `sha-<short>`, `vX.Y.Z` tags.
- **`@degen/proto-ts`: per-package generation with `exportCommonSymbols=false` and generated indexes
  (`typeUrls`, `eventTypes`)** — no name clashes between modules; P05 imports `@degen/proto-ts/degen/token/v1`.

## P02 · x/amm + x/launchpad — 2026-12-08

### Versions (checked 2026-12-08)

| What                   | Version   | Source / notes                                                      |
| ---------------------- | --------- | ------------------------------------------------------------------- |
| Cosmos SDK             | v0.53.9   | unchanged since P01, the latest 0.53 patch (`go list -m -versions`) |
| CometBFT / ibc-go / Go | as in P01 | 0.38.27 / v10.7.0 / 1.26.11                                         |
| `pgregory.net/rapid`   | v1.3.0    | latest release; property tests of both modules                      |
| golangci-lint / buf    | as in P01 | v2.15.0 / 1.76.0                                                    |

CI on GitHub was green (jobs `chain`, `chain-docker` and `ui-browser`) on the branch with P03, P05 and P07 merged in.

### Gas (DeliverTx, `app/defi_gas_test.go`, fresh localnet state)

The test fails if a message exceeds its ceiling: the SDK (P05) can rely on the ceilings in its gas cache. The signature and tx size
are included. On a live network with a large state the numbers are higher due to IAVL reads: **UNVERIFIED** for testnet.

| Message                            | Gas     | Ceiling |
| ---------------------------------- | ------- | ------- |
| `launchpad.MsgCreate`              | 199 981 | 250 000 |
| `launchpad.MsgCreate` + dev buy    | 235 764 | 300 000 |
| `launchpad.MsgBuy`                 | 124 652 | 150 000 |
| `launchpad.MsgSell`                | 124 579 | 150 000 |
| `launchpad.MsgBuy` with graduation | 309 971 | 400 000 |
| `launchpad.MsgClaimCreatorFees`    | 78 009  | 100 000 |
| `amm.MsgCreatePool`                | 187 437 | 250 000 |
| `amm.MsgAddLiquidity`              | 122 913 | 150 000 |
| `amm.MsgRemoveLiquidity`           | 124 183 | 150 000 |
| `amm.MsgSwapExactIn`, 1 hop        | 121 835 | 150 000 |
| `amm.MsgSwapExactIn`, 3 hops       | 193 137 | 250 000 |
| `amm.MsgSwapExactOut`, 1 hop       | 122 599 | 150 000 |
| `amm.MsgSwapExactOut`, 3 hops      | 193 937 | 250 000 |

### Decisions

- **All math is `big.Int` with a 256-bit check on the result (`ErrOverflow`)** — supply is capped at 2^128 − 1, but
  products like `k * 10000` exceed `sdk.Int`; intermediate values are not truncated, and a result overflow
  becomes an error instead of a panic.
- **Rounding: everything the user pays is rounded up, everything they receive is rounded down** — this way k never decreases on any
  trade, and the curve and the pool are always solvent. Property tests (rapid) and the simulation invariants check this.
- **Exact-out on the AMM: `in_after_fee = ceil(...)`, `amount_in = ceil(in_after_fee * 1e4 / (1e4 − fee))`** — this is
  the minimum input: a property test checks that `amount_in − 1` no longer buys `amount_out`. The protocol fee
  is computed from `amount_in`, as for exact-in.
- **A user pool with a launchpad token before graduation is forbidden (`amm:ErrDenomOnCurve`)** — otherwise one could create
  the `(udegen, token, 30 bps)` pool in advance, and graduation, which must create exactly that pool in the same transaction, would fail
  forever (a DoS on any curve). After graduation pools of other tiers are open.
- **The graduation pool's LP is held by the `burn` account rather than burned via `BurnCoins`** — the LP supply stays equal to
  `total_shares` (an invariant), and the shares are locked forever: `burn` has no key and no spend messages. The
  `MINIMUM_LIQUIDITY` of every pool sits there the same way.
- **Transfers to blocked module accounts use only `SendCoinsFromModuleToModule`** — x/bank rejects
  `SendCoins` to a blocked address, so fees and LP go module → module (`treasury`, `burn`).
- **Trimming the last buy refunds the remainder instead of taking it** — the buyer pays exactly
  `q + ceil(q * fee / (1e4 − fee))` for the last `r_token`; the rest is never charged at all (no separate
  "refund" transfer).
- **Curve fee: `fee_creator = floor(fee * creator_share / 1e4)`, `fee_protocol = fee − fee_creator`** — the sum of
  the parts always equals the fee; the rounding remainder and the part not covered by shares go to `treasury` (as in 01 §8).
- **Selling no more than `initial_real_token − r_token` (`ErrInsufficientLiquidity`)** — the math itself does not allow
  withdrawing more than `r_quote`, but an explicit bound is simpler for clients and matches the `QuoteSell` quote.
- **`Curve` stores `initial_real_token`** — progress and sell checks do not depend on governance
  changing the parameters after the curve is created.
- **Dev buy is capped in tokens (`max_dev_buy_bps` of `initial_real_token`), not in quote** — 01 §8 sets the limit as
  "10% of the curve"; with the defaults that is about 242 DEGEN including the fee. The check runs after the buy is computed, in the same tx.
- **The chain checks the TA suffix, the client grinds the salt** — the `create` CLI searches for a salt matching `required_ta_suffix` (3 bech32
  characters ≈ 32 768 attempts, a fraction of a second); the suffix is capped at 4 characters so that the browser search stays fast.
- **A launchpad token is created without a metadata admin and a mint admin** — the buyer sees what will never change; the supply
  is minted directly to the module account through `RecipientModule` from P01.
- **Amounts in `Quote*` queries are strings, not `sdk.Int`** — gRPC-gateway v1 cannot fill custom types from
  query parameters (`field type *math.Int is not supported`), and apps need REST quotes. The server parses the string
  and answers `InvalidArgument` to garbage and to numbers longer than 256 bits. Found by the smoke test on localnet.
- **AMM quotes take a list of pools, and `denom_out` is derived from the pool** — for REST this is simpler than an array of
  `{pool_id, denom_out}`; in messages the route stays explicit, as in 01 §7.
- **Invariants are registered via `RegisterInvariants`, but `app.CheckInvariants` checks them** — the app has no x/crisis
  (it is deprecated), so integration tests and the simulation call the check directly after every block;
  the registration is kept for compatibility with `module.HasInvariants`.
- **The simulation is our own driver of signed txs through FinalizeBlock, not `x/simulation`** — this checks the real
  path ante handler → msg server → events, with message weights and expected errors; `-defi.seed` and `-defi.blocks`
  reproduce a run. A long 3000-block run (seed 5) is green too.
- **Event fields are checked against 01 §13 automatically** — the integration test parses the §13 table, and smoke-defi checks
  `block_results` against the same fields: any divergence between the spec and the code is visible at once.
- **The modules are in genesis, not in the `v0.2.0` upgrade** — the network has not launched yet (localnet and testnet start from
  genesis), so the upgrade's `StoreUpgrades` stays empty. If testnet starts before P02, the `amm` and `launchpad` stores
  are added to `app/upgrades/v0_2_0`.
- **Go ↔ TS golden bytes for `MsgSwapExactIn` and `MsgCreate`** — they catch divergences in field numbers and nested types
  (repeated routes, `degen.token.v1.Metadata` inside launchpad) between gogoproto and ts-proto.

## P03 · x/nftlaunch + x/nftmarket + x/names — 2026-12-08

### Versions (checked 2026-12-08)

| What                 | Version | Source / notes                                                                                                        |
| -------------------- | ------- | --------------------------------------------------------------------------------------------------------------------- |
| `cosmossdk.io/x/nft` | v0.2.0  | latest release; the v0.2.x line is built for SDK 0.53 (like evidence, feegrant, upgrade v0.2.0)                       |
| `pgregory.net/rapid` | v1.2.0  | property tests; this version was already in the SDK module graph, v1.3.0 was not taken to avoid shifting dependencies |
| SDK, CometBFT, Go    | as P01  | v0.53.9, v0.38.27, 1.26.11, unchanged                                                                                 |

CI on GitHub was green (jobs `chain` and `chain-docker`).

### Decisions

- **NFTs are stored by `cosmossdk.io/x/nft`, collections and rules by x/nftlaunch** — `class_id` = Collection Address (01 §2.4),
  so wallets and the explorer see the standard `cosmos.nft.v1beta1` queries and events. Our own NFT store would duplicate
  x/nft with no benefit.
- **NFTs in x/nft have no `uri`; `token_uri` is derived from the collection** — a reveal changes one collection field instead of 100 000
  records; before the reveal all NFTs show `placeholder_uri`.
- **Soulbound is an ante decorator on top of the standard ante chain** (`app.SetAnteHandler(WrapAnteHandler(...))` after
  `appBuilder.Build`) — no need to copy the SDK chain; the decorator runs after the signature and fee checks, so
  its store reads are paid for with gas. It unwraps `authz.MsgExec` (nesting up to 8) and rejects the tx already in CheckTx.
- **The x/nft `MsgSend` recipient must be a wallet, for all collections** — an NFT on a module account (market escrow,
  treasury, gov) would be stuck forever. Minters, admin mint recipients, the royalty recipient and name owners must also be
  wallets (`accounts.CheckWallet`: 20 bytes, not blocked, not a module account, gov included). So a gov proposal cannot
  become the owner of an NFT or a name.
- **Rounding: protocol fees up, royalties down** — `mint_fee_bps` and `market_fee_bps` use `ceil`, royalties use `floor`,
  the remainder goes to the seller; the sum matches to the unit (property test). So rounding always favors the protocol and never
  a third party.
- **The wallet limit is counted per phase** — the allowlist and public phases have their own limits; a shared counter would make
  the public phase's `per_wallet_limit` meaningless for allowlist members.
- **Merkle tree: sorted unique leaves, an odd node is carried up** — the order of addresses in the file and
  duplicates do not affect the root, the proof has no left/right flags; a single-address tree has root = leaf. The leaf domain comes from
  the code name (`"<codename>-allowlist:"`), like for TAs.
- **Listing and offer prices ≤ 2^128 − 1, price keys are 16 bytes big-endian** — the byte order equals the numeric order, so the
  "cheapest first / most expensive first" indexes are read by an iterator without in-memory sorting.
- **`expires_at` ≤ block + 365 days, the expiry queue is keyed by Unix nanoseconds (`Int64Key`)** — `sdk.TimeKey` is deprecated;
  the term limit keeps the key far from int64 overflow (year 2262).
- **The market EndBlocker cannot halt the chain** — each entry is closed in its own cache context; on an error
  the entry is logged and leaves the queue (the entry itself stays and can be cancelled by hand), with the `cleanup_per_block` limit.
- **Every escrow movement emits `cosmos.nft.v1beta1.EventSend`** — the x/nft keeper's `Transfer` does not emit the event, and
  the indexer (P06) needs a single event type for the NFT owner.
- **Names: lazy expiry without an EndBlocker, a year = 365 days** — the status is computed on read; a stale primary
  is deleted on the owner's next action or on re-registration of the name, together with the `primary_for` flag (otherwise a genesis
  export would fail validation, found by a test). The primary is kept during grace so that a renewal does not lose it.
- **A ban on hyphens at positions 3–4 in names** — `xn--` and other IDNA ACE prefixes: a name cannot render as
  a different Unicode name (phishing).
- **A name transfer clears records** — the previous owner's socials must not show up on the new owner's name.
- **Our own invariant registry `chain/invariants` instead of `sdk.InvariantRegistry`** — the x/crisis API is deprecated and
  breaks the linter; our own `invariants.Provider` interface does not depend on the SDK. The invariants (x/token supply, nftlaunch and
  nftmarket escrow, names indexes) are run by tests and `apptesting.CheckInvariants`; they do not run in consensus.
- **The amino name `degen/nftmarket/MsgAcceptCollOffer`** — legacy amino limits names to 39 characters, and the full
  `.../MsgAcceptCollectionOffer` does not fit (a panic at startup). The protobuf type URL does not change.
- **`CLOSE_REASON_CANCELLED` uses the British spelling** — as in the 01 §11 event names (`EventListingCancelled`);
  misspell is disabled on two lines with an explanation.
- **The modules were added to genesis without an upgrade handler** — there is no public network yet (M2 is ahead); `upgrade-test`
  builds the "old" binary from the same code with the `pre_v0_2_0` tag, so the new stores do not get in its way. After M2 launches
  such modules will be added through `StoreUpgrades`.
- **Go↔TS wire-golden for `MsgMint` and `Phase`** — repeated bytes, Timestamp and the nullable `end_time` are encoded in TS
  byte for byte as in Go; the same technique as for `MsgCreateToken` in P01.
- **`merkle.json` is excluded from Prettier** — a Go test writes the file and compares it byte by byte; the formatting belongs to the
  generator.

## P07 · `@degen/ui` "Trench Ops", brand kit — 2026-12-08

### Versions (checked 2026-12-08, all older than a day because of `minimumReleaseAge`)

| What                                                                 | Version                           | Notes                                       |
| -------------------------------------------------------------------- | --------------------------------- | ------------------------------------------- |
| React / React DOM                                                    | 19.3.1                            | peer `^19` in `@degen/ui`                   |
| Vite / @vitejs/plugin-react                                          | 8.4.1 / 6.3.1                     | demo page, Storybook builder                |
| Storybook (`@storybook/react-vite`, addon-a11y)                      | 11.0.3                            | port 6006 (00 §6)                           |
| Tailwind CSS / @tailwindcss/vite                                     | 4.3.5                             | preset via `@theme inline`                  |
| motion                                                               | 15.0.1                            | `motion/react`                              |
| @floating-ui/react                                                   | 0.27.20                           | Tooltip, Popover, Modal, Sheet              |
| @tanstack/react-virtual                                              | 3.14.32                           | DataTable                                   |
| lightweight-charts                                                   | 5.3.0                             | Apache-2.0, attribution by link             |
| lucide-react                                                         | 1.88.0                            | utility icons (ISC)                         |
| satori / @resvg/resvg-js                                             | 0.64.3 / 2.6.2                    | OG and PNG export                           |
| opentype.js                                                          | 2.0.0                             | wordmark generation (dev)                   |
| simplex-noise / d3-contour                                           | 4.0.3 / 4.0.3                     | topo background                             |
| @fontsource/* (Saira Stencil One, Barlow Semi Condensed, Chivo Mono) | 5.3.1                             | files copied into `packages/ui/fonts/`, OFL |
| Vitest / jsdom                                                       | 5.1.2 / 31.0.1                    |                                             |
| Testing Library: react / dom / jest-dom / user-event                 | 16.3.3 / 10.4.2 / 8.0.0 / 14.6.14 |                                             |
| Playwright / @axe-core/playwright                                    | 1.65.2 / 4.14.1                   |                                             |
| @eslint/css / eslint-plugin-react-hooks                              | 2.0.1 / 7.1.1                     | new root dev dependencies                   |

### Decisions

- **`--bone-faint` raised from #7A7663 to #87826D (03 §2 updated)** — the original color gave 4.3:1 on `--mud-950` and 3.9:1 on
  cards, while P07 requires AA via axe. The new one is the same hue, 4.6–5.1:1 on all text backgrounds. Brought to the owner
  as a decision card; if they pick another option, `tokens.css`, `tokens.ts`, 03 §2 and the snapshot baselines change.
- **Components in plain CSS with the `dg-` prefix and CSS variables; Tailwind is only a preset for apps** — the kit
  works in any app and in Storybook without Tailwind, and the classes do not depend on the utility build. Kit styles live in
  `@layer base` / `@layer components`, so app utilities (`@layer utilities`) override them without `!important`.
- **`tokens.ts` is a JS mirror of `tokens.css`** — the chart canvas, satori and the brand export do not read CSS variables.
  `test/brand.test.ts` checks 03 §2 ↔ `tokens.css` ↔ `tokens.ts`.
- **Density is the `data-density` attribute on `<html>`** (03 §7): CSS variables `--row-h`, `--ctl-h`, `--text-base`;
  on `pointer: coarse` dense rows are at least 44px. `AppShell density=…` and the `degenUi()` Vite plugin set it before the first
  paint.
- **Fonts: woff2 (latin) for the web + woff for satori/opentype, files in the package** — no runtime dependency on a CDN or
  Fontsource; `degenUi()` preloads Barlow 400 and Chivo Mono 400. The LCP test checks that there are no external requests.
- **The wordmark is generated from Saira Stencil One with opentype.js and our own path serializer** — `toPathData` in
  opentype.js 2.0 outputs `NaN` on small fractions. The result is `src/brand/wordmark.generated.ts`; a test fails if it
  diverges from `chain.json → brand.short`.
- **`pnpm rename` calls `brand:build` itself (a spawn in `rename.ts`) rather than `&&` in the script** — pnpm appends arguments
  to the end of the script line, so `--name …` would end up in `brand:build`. With `--root` (tests) and `--no-brand` the brand is left alone.
- **OG: `renderOg()` = satori → resvg, fonts are read from the package** — one template for all apps and for
  `brand/export/og-default.png`. Netlify `included_files` for the fonts is **UNVERIFIED** until the first deploy.
- **Lightweight Charts: the logo is off, attribution is a visible "Charts by TradingView" link in the chart footer** —
  the license requires attribution, and a floating logo breaks "Trench Ops". The chart is created after Chivo Mono loads
  (otherwise the price scale is measured with the fallback font) and keeps fit on resize until the user moves the chart.
- **`formatPrice`, `formatAmount`, `parseAmountInput` and `links` (02 §8) temporarily live in `@degen/ui`** — components need
  them now, and the SDK (P05) does not exist yet. P05 moves them without changing signatures, and ui starts re-exporting them.
- **Display rounding truncates toward zero; money is base-unit strings and `bigint`** (00 §9). Float only at the
  boundary with canvas/CSS (`decToNumber`). Sell preset percentages are a floor of the balance.
- **The names TLD in the UI = `CHAIN.codename` (`sapper.degen`)** — `chain.json` has no separate field; added to the freeze list.
- **TradePanel: the quote is debounced by 250 ms with an `AbortController`, stale responses are dropped; impact > 5% requires
  a checkbox; MAX on a buy leaves 0.05 DEGEN for gas (`feeReserve`)** — the reserve is **UNVERIFIED** against
  real P02 gas; an app can pass its own value.
- **DataTable is `role="grid"` with roving focus over rows; loading/empty/error render in a full-width row with no
  height limit** — this way axe finds no invalid grid descendants or "silent" scroll regions.
- **Toasts: a persistent `aria-live="polite"` live region, errors are `role="alert"`** — new elements with `role="status"`
  are announced unreliably, while changes inside an existing region are announced reliably.
- **ConnectWalletModal: Keplr and Leap install links** — `keplr.app/get`, `leapwallet.io/download`, **UNVERIFIED**.
- **The demo page loads the chart lazily (a separate 58 KB gzip chunk)** — the main bundle is ~167 KB gzip (react-dom, motion,
  floating-ui), LCP is 288 ms locally against a 1.5 s budget. `LazyMotion` is not needed yet.
- **The demo port is 6007** (added to 00 §6), Storybook is 6006.
- **Visual snapshots (57 stories tagged `visual`, 390×844) run only locally** — the baselines were taken on Chromium 1243 in
  a Linux container; another Chromium build antialiases fonts differently. In CI a separate `ui-browser` job runs axe over
  all 74 stories and LCP/axe on the demo page.
- **ESLint: a local plugin `scripts/eslint/degen-plugin.js`** — `degen/no-raw-color` (TS/JS in `apps/**` and
  `packages/ui/src/**`, except `tokens.ts`), `degen/css-no-raw-color` (CSS via `@eslint/css`, except `tokens.css`),
  `degen/no-emoji-in-jsx` (Emoji_Presentation, VS16, keycaps; typographic `→ · ⌘ ✓` are allowed);
  `no-restricted-imports` for chart.js, react-chartjs-2, recharts. The shared JS configs are limited to code files so that
  ESLint can lint CSS. Added `eslint-plugin-react-hooks` (rules-of-hooks, exhaustive-deps).
- **Sound is off by default, the `degen:sound` key in localStorage; BootSequence runs once per session, ≤ 3 s, skippable with any
  key, not shown with reduced motion** (03 §5).

## P04 · Nodes and infrastructure — 2026-12-08

### Versions (checked 2026-12-08)

| What                     | Version                                                   | Source / notes                                                                                    |
| ------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Ansible / ansible-core   | 15.1.0 / 2.22.1                                           | `infra/ansible/requirements.txt`; the community.general and ansible.posix collections are bundled |
| ansible-lint, pytest     | 26.11.1, 9.2.0                                            | CI job `infra`, the `production` profile                                                          |
| jsonschema (Python)      | 4.26.0                                                    | validating `peers.json` against `infra/public/peers.schema.json`                                  |
| Cosmovisor               | v1.7.3                                                    | as in P01; archives from GitHub, sha256 pinned in `roles/common/defaults`                         |
| Prometheus               | 3.16.0 (`prom/prometheus`)                                | rules + `promtool test rules`                                                                     |
| Alertmanager             | 0.35.1 (`prom/alertmanager`)                              | native `telegram_configs`, `bot_token_file`                                                       |
| Grafana                  | 13.3.3 (`grafana/grafana`)                                | provisioning of the datasource and the dashboard                                                  |
| node_exporter            | 1.13.1                                                    | binary from GitHub, sha256 pinned                                                                 |
| cAdvisor                 | v0.55.1 (`gcr.io/cadvisor/cadvisor`)                      | on the `services` servers                                                                         |
| Postgres / Redis         | 16.16 / 7.4.12                                            | images on `services-1`                                                                            |
| nginx, certbot, mtail    | from the Ubuntu 24.04 archive (nginx 1.24)                | `apt`, no third-party repositories                                                                |
| docker, compose v2       | `docker.io`, `docker-compose-v2`                          | from the Ubuntu archive                                                                           |
| Server OS                | Ubuntu 24.04 (22.04 supported)                            | the e2e run is on 24.04                                                                           |
| GitHub Actions (release) | setup-buildx v4, login v4, build-push v7, setup-python v6 | docker/build-push-action README; the `release.yml` workflow is **UNVERIFIED** until the first tag |

Everything except the release workflow and real VPS/DNS/Let's Encrypt/Telegram was checked by an `infra/test/e2e/run.sh` run
on 9 docker containers with systemd (see `04-roadmap §3`, the log).

### Decisions

- **Ansible + the `deploy.sh`/`genesis.sh`/`upgrade.sh`/`add-node.sh` wrappers, the inventory as a folder `inventory/<env>/` rather than
  a file `inventory/devnet.ini`** — the environment's `group_vars` live next to `hosts.ini` (versions, genesis addresses,
  `upgrades.yml`, the encrypted `vault.yml`). A new node is still one line in `hosts.ini`.
- **Shared variables are in the `common` role (defaults, a dependency of all roles); the network identity is in
  `group_vars/all/zz_chain.yml` from `pnpm codegen`** — role defaults have the lowest precedence and do not override the inventory;
  network parameters are not hardcoded. ansible-lint `var-naming[no-role-prefix]` for `degen_*` is disabled on purpose.
- **nginx + certbot instead of Caddy** — rate limit and `limit_conn` exist in the stock nginx from the Ubuntu archive, while Caddy
  needs a build with a plugin for rate limiting. For DNS round-robin an unknown ACME token is forwarded to the neighboring proxy
  (a "ring"), so each RPC renews its own certificate by itself.
- **Node RPC, REST and gRPC listen on 127.0.0.1 only; from outside only through nginx on 443** — a deviation from the P04 text
  ("26657/1317/9090 are open on RPC"): otherwise limits, TLS and the `unsafe_*` block could be bypassed with a direct request to the port.
- **JSON-RPC POST bodies are not filtered** — the block on `unsafe_*`, `dial_*`, `dump_consensus_state`, `consensus_state` applies
  to GET paths; in a POST body the method is visible only through njs/Lua. Unsafe methods are off in `config.toml` anyway
  (`unsafe = false`); what remains is the heavy `dump_consensus_state` via POST, limited by the shared rate limit.
- **The RPC proxies themselves serve binaries, genesis, `peers.json` and `install.sh` (`https://rpc.<domain>/…`)** — the repository
  is private, and GitHub Release assets require authorization. GitHub Release remains the source for `degend_source: url`.
  The hub (P16) gets the `apps/hub/public/[devnet/]peers.json` snapshot and should proxy the live file from RPC.
- **`peers.json` (02 §12.3): `persistentPeers` are only RPC nodes, validators are hidden (`private_peer_ids` on RPC and seed)** —
  less surface for DDoS on validators.
- **The state sync trust point is in `peers.json`, refreshed by a timer on RPC every 10 minutes (the block 2000 below the tip)**
  — `install.sh` takes it from there without trusting a single RPC on its own; without a trust point it computes one itself. `trust_period` is 16 h
  (2/3 of the 24 h `unbonding_time`).
- **`dockerImage` in `peers.json` is the repository without a tag, the tag = the binary version** — `install.sh --docker` picks the image
  of the version the network runs now (`abci_info.version`) rather than the latest release, which may be waiting for its height.
- **Validator operator keys use a `file` keyring with a password from vault; the mnemonic sits at 0400 on the server until the backup** —
  keys are created on the machine and never leave it; `backup-validator-keys.yml` encrypts them with the operator's age key before export
  and (optionally) deletes the mnemonic.
- **Genesis account addresses (`faucet`, `treasury-op`, …) are set in the inventory (`genesis_addresses`), not as keys** —
  the treasury and faucet mnemonics never reach the servers or the repository; the `degen_resolve_allocations` filter
  replaces `{"key": name}` with `{"address": …}` and checks the bech32 prefix.
- **The genesis coordinator is the seed node** — it is not a validator, so compromising it yields no keys; pre-genesis and gentx
  assembly happen there, and the controller keeps only the artifacts.
- **A genesis validator's self-stake = its share minus 1000 DEGEN** (like `degend genesis validator-stake` in P01) — a reserve for
  fees and a share of the upgrade deposit.
- **The upgrade deposit is split between validators; the deposit and vote gas is fixed (`upgrade_vote_gas` 400 000)** —
  each validator has only the 1000 DEGEN reserve; with `--gas auto` the simulation before the previous deposit is included does not
  account for the start of voting, and the transaction failed with out of gas (found in e2e).
- **`./upgrade.sh` waits for the vote result only if `voting_period` ≤ 10 minutes** — on devnet/testnet (1 h)
  the script stages the binary, votes and prints the plan; the upgrade is checked before the height per the runbook. The height must be
  no closer than `2 × voting_period + 60` blocks.
- **Cosmovisor without a data backup before an upgrade (`UNSAFE_SKIP_BACKUP=true`)** — a 150–200 GB copy on the same machine
  eats disk and downtime; turn it on with `degend_upgrade_backup: true`.
- **Validators: `tx_index = null`, API off, pruning custom (1000), no snapshots; RPC-2 takes snapshots** — less
  disk and surface; transaction queries go through RPC (that is why `./upgrade.sh` checks txs through the public RPC).
- **Docker from the Ubuntu archive, monitoring on the host network at 127.0.0.1, Grafana through an SSH tunnel** — published
  docker ports bypass ufw; this way no UI is exposed.
- **Service metrics are the 02 §12.2 contract (`degen_indexer_lag_blocks`, `degen_bridge_paused`,
  `degen_faucet_balance_low`)** — P06, P09, P14 expose them at `/metrics`; the faucet balance comparison is `BigInt` inside the
  service, and amounts are not exported as metrics. Until those blocks the `services` role starts only Postgres, Redis and cAdvisor.
- **nginx listens on `[::]` only when the kernel has IPv6** — some VPS images turn IPv6 off, and `listen [::]:80` crashes
  nginx (found in e2e).
- **The deploy rehearsal is 9 privileged Ubuntu 24.04 containers with systemd and sshd (`infra/test/e2e`)** — the same
  playbooks run over SSH as on a VPS; checks: genesis, TLS, 403/429, nmap, an alert in the mock Telegram, an upgrade, state sync.
  The differences from a VPS (a shared kernel and clock: no sysctl, swap or chrony) are switched by one flag, `degen_in_container`.
- **A node with state sync starts on the binary of the snapshot height, not the current one** — state sync restores the latest
  snapshot (a multiple of `snapshotInterval`), and right after an upgrade it is still below the upgrade height; the new binary on the old
  state stops with `BINARY UPDATED BEFORE TRIGGER`. `install.sh` and the `degend` role take the release with a height
  ≤ the snapshot as `current` and stage the rest in `upgrades/` (found in e2e).
- **A node release on a `vX.Y.Z` tag: amd64/arm64 binaries + `SHA256SUMS` in a GitHub Release, a multi-arch image in GHCR** —
  the Dockerfile cross-compiles on the builder's platform, so no arm64 emulation is needed. **UNVERIFIED** until the first tag.

## P05 · `@degen/sdk` + `@degen/react` — 2026-12-09

### Versions (checked 2026-12-09, `npm view <pkg> version`)

| What                                                  | Version                  | Notes                                                                                    |
| ----------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------- |
| `@cosmjs/stargate`, `@cosmjs/proto-signing`, `/amino` | 0.39.0                   | latest stable; direct and amino signing, `StargateClient`                                |
| `cosmjs-types`                                        | 0.11.0                   | `cosmos.*` types for the registry and decode                                             |
| `@noble/curves`, `@noble/hashes`                      | 2.5.0                    | secp256k1 (RFC 6979, low-S), sha256, ripemd160, pbkdf2, scrypt; one copy via `overrides` |
| `@scure/base`, `@scure/bip32`, `@scure/bip39`         | 2.4.0                    | bech32, base64/hex, HD derivation `m/44'/{coin}'/0'/0/{i}`                               |
| `zod`                                                 | 4.6.7                    | `zod/mini` import in the msg builders                                                    |
| `@tanstack/react-query`                               | 5.108.7                  | peer `^5.100.0` in `@degen/react`                                                        |
| `react`, `react-dom`                                  | 19.3.1                   | peer `^19.0.0`                                                                           |
| `typedoc` / `esbuild` / `vitest`                      | 0.28.20 / 0.28.2 / 5.1.2 | docs / bundle size and the test page / tests                                             |
| `jsdom` / `@testing-library/react` / `ws`             | 31.0.1 / 16.3.3 / 8.23.1 | hook tests                                                                               |

### Decisions

- **`@noble/curves` instead of `@noble/secp256k1`, `@scure/base` instead of `bech32`** — a deviation from the P05 §1 list. CosmJS
  0.39 and `@scure/bip32` already pull in `@noble/curves`, and `@scure/base` covers `bech32`. Separate packages would put two implementations
  of the same thing into the bundle. Both libraries are audited and need no Node polyfills.
- **The msg schema and amino converters are generated from proto descriptors, and the Go test `TestAminoGolden` pins them** —
  hand-written converters for ~50 messages would diverge from the chain on small things: empty fields, `omitempty`, Timestamp, Int and Dec.
  Go writes `test/fixtures/amino-golden.json` (128 cases: all fields, every other field, empty), and TS compares the sign doc
  bytes. Any proto change without regeneration breaks the SDK test.
- **The msg builders validate with `zod/mini`** — full zod pulls the whole method-chaining API into the bundle even if
  only a couple of schemas are used. Mini offers the same checks as functions and is tree-shaken.
- **`decode` covers every registry typeUrl** — a test checks `DECODED_TYPE_URLS` against the registry. All strings from
  a message go through `cleanText`. There are three risk levels. `danger`: gov-only messages (`MsgUpdateParams` and the like) and
  unknown typeUrls. `warn`: no slippage protection (min out = 0), irreversible actions (burn, renouncing a role,
  freezing metadata), a name or assets leaving the wallet, multi-send, validator and staking settings, gov deposits,
  donations, an IBC transfer. Everything else is `normal`.
- **Starting gas is the P02 ceilings (`DEFAULT_GAS`); the rest is simulate × 1.3 with a keyed cache** — known messages
  skip simulate: one network round trip less for every trade. The key accounts for the number of swap hops, a dev buy on
  create and the router's `graduation` hint. After an out-of-gas the key is forgotten. The values for a testnet with a large state are
  **UNVERIFIED**, as in P02.
- **Simulate uses a 1 udegen fee** — with an empty fee the ante handler skips the fee transfer (~16k gas), and the limit
  came out too low. The amount does not affect gas.
- **TxManager: a local sequence increment, one retry on mismatch with a re-read** — 10 sequential and 10
  parallel sends pass without errors (a test on a fake chain + e2e). If a broadcast broke off on the network,
  the sequence is re-read before the next tx: it is unknown whether the first one arrived.
- **Simulate errors over REST are parsed using the descriptions from `errors.go`** — REST returns only text. The
  `codespace/code/description` table is generated from `chain/x/*/types/errors.go`. Generic descriptions (`unauthorized`)
  are resolved in favor of the tx's message modules. The 02 §10 table is checked by a test against `humanize`.
- **Router: direct pools and paths through any shared denom; a third hop only if there are no shorter paths** — P05 §1 asks for
  "a direct pool and a path through `udegen`, up to 3 hops". A shared denom `M` covers both `udegen` and future pairs with LP and
  bridged tokens. A three-hop search costs two extra requests, so it runs only when there are no 1–2-hop paths. The best
  path is the maximum output (exact-in) or the minimum input (exact-out); on a tie, fewer hops. The limit is `min(3,
params.max_hops)`.
- **Exact-out on the curve is the minimum `quote_in`, sent as a regular `MsgBuy`** — launchpad has no exact-out
  message. The SDK computes the smallest input that yields the required number of tokens (with the fee rounded up) and sets
  `min_tokens_out` = target − slippage. For a sell it binary-searches the smallest `tokens_in`.
- **ADR-036: `signArbitrary` → the CosmJS `serializeSignDoc` sign doc with `sign/MsgSignData`** — this is how Keplr and
  Leap sign; a test checks the SDK bytes against CosmJS. `verifyAdr036` accepts only low-S, like the Cosmos SDK verifier.
  `signIn` refuses to sign a message that does not match the 02 §6 template for this address, host and nonce.
  So a phishing API cannot slip in someone else's domain.
- **`adr036.json`: 4 cases with `name` and `signBytesHex`** — P06 checks both the sign doc assembly and the signature at once. The keys are
  `sha256("degen-adr036-test-key-<i> TEST ONLY")`, public.
- **The `encryptSecret` v1 envelope: AES-256-GCM with the header as AAD** — PBKDF2-SHA256 600k (the default, WebCrypto) or
  scrypt N=2^17, r=8, p=1. The KDF parameters and the algorithm are part of the AAD, so tampering with the iterations or the algorithm breaks
  decryption. Bounds are set for reading foreign envelopes: PBKDF2 100k..10M, scrypt N 2^14..2^20, r ≤ 32, p ≤ 16.
  Otherwise a file with N=2^30 would hang the tab. The password is NFKC-normalized. The format is shared by the wallet (P08) and trading
  wallets (P10).
- **The build is `tsc` with `rewriteRelativeImportExtensions`, no bundler** — the sources import `.ts`, as in the whole
  monorepo. TS 5.9 rewrites the paths to `.js`, and a post-process fixes the `.d.ts` files. Every file stays a module, so
  tree-shaking in apps works per file. Workspace dependencies are external (`paths: {}` in the build tsconfig).
- **The `core` entry has no CosmJS, protobuf or zod; a script checks the 60 KB gzip budget** — light apps (the screener,
  explorer lists, the hub) take `@degen/sdk/core`: 27.3 KB gzip. `size` fails when the budget is exceeded.
- **The mock server is in `test/`, not in `src/`** — apps need it until P06, and so do tests, but it must not end up in the published
  package. The `./mock-server` export exists only in the workspace `exports`, not in `publishConfig`. The data is deterministic with
  `--seed`. The market is computed with the same SDK math, so charts, curve progress and graduation in the mock look plausible.
  The Pulse columns follow the P06 rules: new = on the curve, younger than 60 min and progress < 60%; stretch = ≥ 60%; migrated =
  graduated within 24 h.
- **An Origin check for unsafe methods in the mock (403)** — the CSRF rule 02 §6 item 5 that P06 will have. Apps
  catch cookie and CORS errors right away.
- **`ws` instead of the built-in WebSocket in the `@degen/react` tests** — jsdom replaces the global `Event`, and Node's built-in
  WebSocket fails with `event must be an instance of Event`. The SDK accepts a constructor through the `WebSocket` option.
- **Hooks render no UI and make no `fetch` calls** — all requests go through the SDK clients from `DegenProvider`; toasts and links
  are rendered by `@degen/ui`. `autoConnect` never brings up the `local` wallet: the app decrypts the trading wallet key
  with the password.
- **The `wallet-check` test page is plain HTML without `@degen/ui`** — it is a test bench for checking
  Keplr/Leap by hand, not an app. P07 is not in the branch base yet. All text is output through `textContent`. The bench ran with
  an emulated Keplr API on top of `LocalSigner` on localnet (direct and amino-only: the sign-in signature and a 1 udegen transfer
  pass). The real Keplr and Leap extensions were not tested: **UNVERIFIED** (the check procedure is in `packages/sdk/SETUP.md`).
- **Typedoc writes to `apps/docs/public/reference/sdk` (HTML) and `apps/docs/src/generated/sdk-typedoc.json`, both in
  `.gitignore`** — generated HTML in git would bloat the diff of every PR. P16 runs `pnpm --filter @degen/sdk
docs` when building the site.
- **ESLint: `no-non-null-assertion` is off only in tests** — in tests `!` after `expect(...).toBeDefined()`
  reads better than a guard. In `src/` and `scripts/` the rule applies, and every occurrence was rewritten.
- **Turborepo fails in this environment with `Exec format error`** (as in P00–P03) — checks ran through `pnpm -r run
typecheck`, `pnpm --filter … test`, and the root `pnpm lint` and `pnpm format:check`.
- **`@degen/types` for P05 is 0.5.0, not 0.4.0** — P04 was merged into `main` earlier and already took 0.4.0 (02 §13). When merging
  `main` into the P02 branch, the P05 entry was moved to 0.5.0 in 02 §13, `CHANGELOG.md` and `package.json`; the content did not change.

## P06 · Indexer + API — 2026-12-09

### Versions (checked 2026-12-09, `npm view <pkg> version`)

| What                                              | Version                                 | Notes                                                               |
| ------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------- |
| Node (images)                                     | 22.23.5 (`node:22.23.5-bookworm-slim`)  | same as `.nvmrc`; `NODE_IMAGE` selects a mirror                     |
| `fastify` / `fastify-type-provider-zod`           | 5.12.8 / 7.0.0                          | zod DTO schemas drive both validation and OpenAPI                   |
| `@fastify/{compress,cors,etag,multipart,swagger}` | 9.3.1 / 11.4.3 / 6.2.2 / 10.1.9 / 9.9.6 | gzip/br, CORS allowlist, ETag on lists, uploads, `/v1/openapi.json` |
| `postgres` (postgres.js)                          | 4.2.0                                   | Postgres 16                                                         |
| `ioredis`                                         | 6.1.1                                   | Redis 7                                                             |
| `@prometheus-io/client`                           | 0.16.1                                  | `degen_*` metrics                                                   |
| `sharp`                                           | 0.35.6                                  | media re-encoding to webp                                           |
| `@aws-sdk/client-s3`                              | 3.1187.0                                | R2/S3; added to `minimumReleaseAgeExclude` (fresh release)          |
| `ws`                                              | 8.23.1                                  | WS hub and the RPC client                                           |
| `pino`                                            | 10.4.0                                  | JSON logs                                                           |
| `esbuild`                                         | 0.28.2                                  | service bundles for Docker                                          |

### Decisions

- **One shared package `services/shared` (DB schema, math, DTO mapping, env)**: the indexer and the API compute
  everything the same way. Prices, PnL and amount formats live in one place with one set of tests.
- **API response schemas are the zod DTO schemas of 02 §2, and the serializer enforces them
  (`API_VALIDATE_RESPONSES=true` by default)**: a contract mismatch becomes a 500 and fails the contract test instead
  of reaching the apps. The same schemas generate OpenAPI.
- **postgres.js: bind JSON as `${JSON.stringify(x)}::text::jsonb`, fold fragment arrays with `reduce`, parenthesize
  before casting `(${x})::text`**: otherwise postgres.js sends an object as a text parameter, an empty array in a
  template becomes a `$n` parameter, and `::` binds tighter than unary minus. All three bugs showed up on live data
  (500 on `/nft/collections?sort=floor` and on the trait filter).
- **`numeric` stays a string, `int8` is parsed to a number**: amounts stay exact, and heights, ids and counters are
  guaranteed to stay below 2^53.
- **Partitions: `trades` monthly by `ts`, `events_raw` per 100 000 heights, kept 30 days**: trades are read in time
  windows; raw events are only for the explorer and debugging, and old partitions are dropped whole without `VACUUM`.
- **The price of a curve trade is the curve side (buy `quote_net`, sell `quote_gross`); `quoteAmount` is the trader
  side**: a buy and a sell in the same curve state show the same price, candles do not jump by the 1 % fee, and
  volume and PnL count what was actually paid.
- **PnL on transfers: incoming tokens have zero cost basis and flag the position `transfer_in`; outgoing tokens take
  their share of the cost basis with no realized PnL**: a transfer is not a trade. Zero cost honestly shows the tokens
  were free, and the flag lets the UI say so.
- **Snipers are buyers (except the creator) in the creation block and the next `risk.sniperBlocks` = 2 blocks, set in
  the `config` table (TUNE)**: with ≈1 s blocks that is the first ≈3 seconds, and the threshold changes without a
  release.
- **`bundlePct` is the share of circulating supply bought in the creation block by non-creator buyers that share a
  first funder; `null` without a creator**: it exposes wallet bundles funded in advance from one address.
- **Collection `change24hPct` is the change of the average sale price, last 24 h vs the 24 h before**: one listing
  moves the floor easily, while the average sale price reflects the market.
- **Pool APR = 24 h LP fees × 365 / TVL, not compounded; `null` when TVL is 0**: a simple, checkable estimate. The
  `SIM` badge in the UI stays with the apps.
- **A Lua script in Redis builds each WS frame (`INCR` of the channel seq + `PUBLISH` of the ready string,
  atomically)**: every API instance sees the same `seq` order, and the hub forwards the string without re-serializing.
- **`token:` and `pulse:` are throttled at the publisher (stats tick every 1 s, Pulse in batches), not in the hub**: one
  place decides the rate, and every API instance sends the same frames with the same `seq`.
- **Commit → WS latency is measured from the header time of block H+1**: in CometBFT (BFT time) the header time of H is
  the commit time of H−1, so measuring from the header of H gave ≈840 ms instead of the real 21–32 ms.
- **`tx:{hash}`: when the tx is already in the DB, the hub answers from the DB at once**: a subscription that arrives
  after the block (fast blocks, slow client) would otherwise never get its confirmation.
- **Indexer lag in `/healthz` and `/v1/status` is measured from the node height via RPC `/status` (max with the height
  in Redis)**: when the indexer dies, the Redis height freezes and the lag would look like zero.
- **`NetworkStatus.service?: ServiceHealth` is an optional field in REST only**: it meets the P06 requirement to show
  missing env without a new endpoint; the WS `status` channel does not carry it. Only variable names are shown.
- **Boost = `MsgFundCommunityPool` with memo `degen:app=screener;v=1;boost=<ta>` (the user's decision)**: the send
  restriction of module accounts blocks `MsgSend` to the treasury. The indexer counts the amount the sender's balance
  dropped by in that message; the score decays linearly over `config.boost.decayHours` = 24 h. P12 sends exactly this
  message.
- **Genesis: balances from `bank` minus the gentx self-delegations (moved to the bonded pool); token/amm/names/nft
  module states are not imported, only a warning is logged**: the localnet and devnet genesis files have none. If
  they ever do, `reconcile` shows the mismatch right away.
- **Quests: `progress`/`target` of value quests are whole DEGEN (numbers), `done` is decided in base units; the
  trader's own tokens (trader = creator) never count in `swap_*` and `curve_buy_count`; `swap_*` counts AMM pools only,
  curves are `curve_buy_count`**: a JSON number keeps its precision, and rounding never completes a quest early. Wash
  trades in your own token must not earn points.
- **X: state, verifier and session address live in the signed cookie `degen_x_oauth` (10 min, `Path=/v1/auth/x`); the X
  token is revoked right after `users/me` and never stored; without `X_CLIENT_SECRET` the client is public**: no
  server-side state store is needed, and a database leak gives no access to X accounts.
- **`TRUST_PROXY` is the number of trusted proxies (1 = nginx on the host, 2 = a CDN in front of nginx), and the first
  hop must be a private address**: found in review. With `trustProxy: true` Fastify took the leftmost
  `X-Forwarded-For` address, which the client writes itself, so rate limits and the `/internal/*` allowlist could be
  bypassed. Fastify 5.12 no longer accepts a numeric `trustProxy`, so a trust function is used (`src/net.ts`), and
  the WS hub applies the same rule.
- **Rate limits are fixed windows in Redis with values from env (`RATE_LIMIT_PER_SECOND` 60, `RATE_LIMIT_PER_MINUTE` 600)**: shared by all instances; tests and staging need other values without code changes.
- **Media are addressed by the sha256 of the final webp, key `media/{sha}.webp`, public URL `media.{DOMAIN}/{sha}.webp`
  with a CDN path rewrite; on localnet without S3, `MEDIA_DIR` and serving by the API itself**: this is 02 §7,
  identical images are not duplicated, and local uploads work without a cloud.
- **A WS upgrade without `Origin` is allowed, a foreign `Origin` gets 403**: bots and services connect without a
  browser, while other sites cannot open a socket on the user's behalf.
- **The load test is our own `load:ws` script (the real hub + Redis + clients in a separate process), not k6**: it
  measures the hub itself and runs without a staging server or external tools. Through nginx on a server:
  **UNVERIFIED**.
- **Docker: one esbuild bundle `dist/main.js`, `sharp` installed by npm in the build stage for the image platform,
  migrations in `/app/migrations` (`DEGEN_MIGRATIONS_DIR`), user `node`**: the image has no sources or dev
  dependencies (≈340–390 MB, mostly Node). The `NODE_IMAGE` argument is for when Docker Hub answers 429 (as it did in
  this environment).
- **Integration tests get their own database (`<db>_indexer`, `<db>_api`) and Redis DB; in CI they fail without the
  variables, and turbo passes `TEST_*` into the task env**: turbo runs packages in parallel, and a shared schema would
  break the neighbouring package. Silently skipping integration in CI is worse than failing.
- **The indexer applies migrations on start under an advisory lock; the API does not**: one owner of the schema, and
  parallel starts are safe.
- **`openapi.json` is not committed**: the API serves it (`/v1/openapi.json`), and
  `pnpm --filter @degen/service-api openapi` writes the file for external generators. A committed 350 KB generated file
  would go stale with every PR.
- **`02-x-login-reference.md` and `03-supabase-reference.md` from the sites project are missing**: X linking follows
  the public X OAuth 2.0 + PKCE docs and is **UNVERIFIED** until checked with a real app (`services/api/SETUP.md` §4).
  P06 does not use Supabase: sessions and data live in our own Postgres.
- **Docs and repository text are English only (project rule from 2026-12-09)**: setup guides are `SETUP.md`, with no
  localized copies.
- **Turborepo still fails with `Exec format error` in this environment**: checks ran through `pnpm -r test`,
  `pnpm -r typecheck`, the root `pnpm lint` and `pnpm format:check`.

## Repository — 2026-12-09

- **The repository was recreated and every commit is English only**: the project language rule covers the whole
  history, not just the current tree, and a rewrite of the old repository would still leave old commits reachable
  through closed pull requests. The new history keeps the same 44 commits, authors, dates and messages; only the
  text was translated and `*.ru.md` files became `*.md`. Clones made before 2026-12-09 must be replaced with a fresh
  clone and must not be pushed.
- **Pull request numbers and CI run IDs from the old repository are gone**: the roadmap (§3) points at merge commits
  instead, and new pull requests start again from #1.

## P10 · Degen Swap — 2026-12-09

### Versions (checked 2026-12-09, `npm view <pkg> version`)

| Package                | Version | Note                                                                                          |
| ---------------------- | ------- | --------------------------------------------------------------------------------------------- |
| @tanstack/react-router | 1.171.0 | code-based routes, typed search for `/`                                                       |
| zustand                | 5.1.0   | persisted swap settings, connect modal state                                                  |
| lucide-react           | 1.88.0  | 1.89.0 is out but younger than `minimumReleaseAge`; same as the workspace                     |
| vite                   | 8.4.1   | 8.4.2 is out, same reason; React 19.3.1, TanStack Query 5.108.7, Tailwind 4.3.5 as in P05/P07 |
| @playwright/test       | 1.65.2  | as in `infra/localnet`; `PW_CHROMIUM_PATH` when the installed browser differs                 |

### Decisions

- **The pre-sign re-check recomputes the quote with the SDK math on fresh chain reads (`getPool` per hop,
  `getCurve`) and compares with the limits already written into the msgs (min out / max in)**: the chain enforces
  exactly those limits, so "stale beyond slippage" means "this tx would fail with `ErrSlippage`". A failed check
  turns the button into "Price updated — review" instead of sending; a vanished pool or a completed curve refetches
  the quote.
- **The swap button is one pure function (`swapButtonState`), first failing check wins**: every state the spec names
  (not connected, no balance, no route, high impact, stale quote) is a unit test, and the order is the order a user
  fixes things in.
- **Gas reserve 0.05 DEGEN (`FEE_RESERVE`, the P07 TradePanel default)**: MAX on DEGEN and any trade keep it, so a
  user cannot sign a tx that cannot pay its fee.
- **Graduation is detected two ways: the token's `curve.complete` flips over WS `token:{ta}`, or a tx fails with
  `ErrCurveComplete`**; both refetch the quote, and the toast fires when the venue of the same pair goes from curve
  to amm. The e2e covers it with the page open while another account buys out the curve.
- **Spoof check folds symbols (NFKC, upper case, no separators, Cyrillic and Greek capitals and `0` mapped to Latin
  letters, invisible characters stripped) and compares with verified tokens found through `/v1/search`**: the
  confusables table is written as `\u` escapes so the repository stays free of non-English letters.
- **Liquidity forms derive the other side from the typed one at the current reserves, rounded up**: the typed side
  then binds in `min(max0*S/r0, max1*S/r1)`, and the derived side re-computes live as `pool:{id}` updates. Slippage
  for `min_shares` / `min_a` / `min_b` comes from the swap settings, one slippage for the whole app.
- **Fee estimate = growth of the per-share invariant `sqrt(r0*r1)/S` since the deposits read from `add_liquidity`
  activity (the creation deposit counts at L = 1)**: fees grow k while price moves do not, so this separates fees
  from impermanent loss without an indexer change. It reads up to 10 activity pages and says "partial" beyond that;
  LP received by transfer has no entry and makes the estimate low.
- **No TVL history chart on `/pool/:id`**: the API has pool candles (price, volume) but no TVL series. The page
  charts price; a TVL endpoint is in the roadmap backlog. No contract was changed in P10.
- **Pool candles and trades show only for pools with a DEGEN side**: that is what the indexer keeps (trades are
  priced in DEGEN); token/token pools show an empty state instead of a wrong chart. Pool trades are the token's trades
  filtered by `poolId` (there is no per-pool trades endpoint).
- **The page owns its `DegenSocket` and passes it to `DegenProvider`**: the provider closes a socket it created in
  its effect cleanup, and React StrictMode runs that cleanup once on mount in development, so the socket was closed
  for good and the header showed OFFLINE with no live updates. Production builds were not affected. The proper fix is
  in `@degen/react` (create the socket in the effect, or close it only on a real unmount); every app on the provider
  in StrictMode has the same dev-only problem until then.
- **Pool screens (`/pools`, `/pool/:id`, `/positions`, `/create`) and the pair chart load lazily**: most visits land on
  `/` from a link, and the chart sits behind a tab on mobile. The entry chunk is still ≈2.5 MB raw / ≈510 KB gzip,
  mostly `@degen/sdk` (CosmJS signing and the protobuf registry); shrinking it needs SDK changes (lazy signing and
  registry), so the chunk warning limit sits just above today's size to catch regressions.
- **The e2e wallet is a TEST ONLY `window.degen` provider (02 §5 shape) bridged into Node with
  `page.exposeFunction`**: keys never enter the page, the app runs its real connect flow and SDK adapter (so the memo
  `degen:app=swap;v=1` is asserted as the wallet receives it), and the chain is real. Specs share chain state and run
  serially; each swap compares the balance change with the quoted amount to the base unit.
- **E2E lives in `apps/swap/e2e` with its own Playwright config, not in `infra/localnet`**: blocks P08–P16 land in
  parallel, and app-local suites avoid editing one shared config. `DEGEN_E2E=1` gates them like the SDK e2e.
- **Exact amounts are exposed to tests as `data-*` attributes (quote, add and remove previews)**: the screen shows
  truncated display amounts, and the e2e must compare base units.
- **Turborepo still fails with `Exec format error` in this environment**: checks ran through
  `pnpm --filter @degen/swap typecheck|test|build|e2e`, ESLint and Prettier on `apps/swap`.

## P11 · Degen Pump — 2026-12-09

### Versions (checked 2026-12-09, `npm view <pkg> version`)

| What                      | Version                | Notes                                                                  |
| ------------------------- | ---------------------- | ---------------------------------------------------------------------- |
| `@tanstack/react-router`  | 1.171.0                | code-based routes, typed search params, lazy pages, scroll restoration |
| `@tanstack/react-virtual` | 3.14.32                | window virtualizer for the board grid                                  |
| `@tanstack/react-query`   | 5.108.7                | same as `@degen/react`                                                 |
| `zustand`                 | 5.1.0                  | settings (persisted) and UI state                                      |
| `motion`                  | 15.0.1                 | same as `@degen/ui`                                                    |
| `lucide-react`            | 1.88.0                 | icons, 1.5 px stroke per 03                                            |
| `@playwright/test`        | 1.65.2                 | E2E on localnet                                                        |
| React / Vite / Vitest     | 19.3.1 / 8.4.1 / 5.1.2 | as in P07                                                              |

### Decisions

- **Quotes are local `math.curve` on the indexer's live curve state plus the chain's fixed `initial_real_token`;
  right before signing the panel reads `curves/{ta}` from the chain and refuses a trade that is already known to
  fail (curve complete, `min_out` not met)**: quotes stay instant on every WS tick, and nobody pays gas for
  `ErrCurveComplete` or `ErrSlippage` caused by a block that landed between the quote and the click.
- **A buy whose quote completes the curve is sent with the `graduation` gas hint**: graduation (pool creation, LP
  burn) runs in the same tx and needs the P02 gas ceiling for it.
- **Dev buy `min_tokens_out` is the exact preview (no slippage)**: `MsgCreate` creates the curve and buys in the same
  tx, so nothing can trade before it; any difference would be a bug, not a market move.
- **The dev buy maximum is `min(max_dev_buy_bps cap, balance − create_fee − 50 000 udegen gas reserve)`**: the deploy
  must never fail on fees after the user picked "max".
- **The deploy form mirrors x/token validation in TypeScript (`src/lib/validate.ts`) and its tests are the cases of
  `chain/x/token/types/validation_test.go`; live `x/token` params (description length, image schemes) override the
  defaults**: no gas is spent on a rejection, and drift between the chain and the form fails a test.
- **An image goes on chain only when its URL scheme is in `allowed_image_schemes`; otherwise the coin deploys without
  an on-chain image and the form says so**: localnet media are `http://127.0.0.1:8080/media/…`, which the chain refuses
  by design (`https`/`ipfs` only). Blocking the deploy over a preview image would break localnet.
- **The image is uploaded before signing, with ADR-036 sign-in offered from the form; static images are cropped 1:1
  on a canvas and sent as PNG (JPEG above 2 MB), GIFs are uploaded as they are**: P11 §2 requires the upload first;
  the server re-encodes everything to webp anyway, and a canvas would drop a GIF's animation.
- **The vanity TA is ground in one long-lived Web Worker per form, restarted on account change or after
  `ErrTaExists`/`ErrTaSuffix`; a result for another account is never offered**: the TA is ready before the user finishes
  typing, and a switched wallet cannot deploy with a salt ground for someone else.
- **Board stats go through one `LiveStatsStore` (batch 250 ms, flash 600 ms keyed by a sequence number) instead of
  per-card query updates**: a burst of trades re-renders each card once, and a second trade restarts the flash.
- **"About to graduate" and "Graduated" use `/pulse?col=stretch|migrated`; Trending is `/trending?window=h1`
  filtered to `status=curve`; New is `/tokens?sort=new&status=curve` plus `tokens:new` batched**: exactly the sources
  of P11 §1, with no new endpoint.
- **King of the Trench = the curve coin with the highest progress among trending h6 and the final-stretch column that
  traded or launched in the last 6 h**: the API has no "progress over 6 h" endpoint, and these two lists contain every
  coin that can qualify.
- **NSFW filter = `Token.nsfwReports > 0` or a coin this browser reported (kept locally, last 500)**: moderation hides
  coins only after review; the reporter should not see the coin again right away.
- **New additive contract fields `Token.replies` and `Token.nsfwReports`, and `GET /v1/comments?author=`
  (`@degen/types` 0.7.0)**: the board card needs a reply count and the NSFW filter needs report counts without N extra
  requests; the profile "Replies" tab needs comments by author. Optional fields keep every existing client working.
- **Thread "Top" sorts the loaded pages by likes on the client**: the API sorts comments newest first only, and a coin
  thread is small enough; a server-side sort is a follow-up if threads grow.
- **Lookalike warning: NFKC + a homoglyph fold (digits, Cyrillic, Greek → Latin) compared with the verified tokens
  (top 200 by mcap with `verified`)**: catches `D3GEN` style copies and tickers written with Cyrillic or Greek look-alike letters without a server change. A verified
  token outside the top 200 is not checked (limit noted).
- **User text is rendered as text only; links in comments are not clickable; social links show their host and open
  with `rel="noopener noreferrer"`**: P11 §3 and §5; the server already strips unsafe characters, the client strips
  them again before display.
- **Fix in `@degen/react`: the provider closes its own socket only on a real unmount (deferred one tick), not on a
  StrictMode effect replay**: in dev, StrictMode ran the cleanup once and every app showed the socket as offline; a
  test (`packages/react/test/provider.test.tsx`) covers it.
- **Local dev and E2E use `http://127.0.0.1:3003`**: the local API cookie is `SameSite=Lax` on `127.0.0.1:8080`, so
  `localhost:3003` is cross-site and sign-in fails. Aligning local `APP_URLS` with the API host is left to P00/P06.
- **E2E wallets are a Keplr stand-in that signs in Node with the localnet test keys read from
  `chain/scripts/genesis/test-mnemonics.env` (never copied into code)**: Degen Wallet (P08) is not ready, and the app
  must work with any 02 §5 provider; the real wallets stay **UNVERIFIED**.
- **The entry chunk stays ≈2.4 MB raw / ≈500 KB gzip and `chunkSizeWarningLimit` is raised for it**: it is the SDK
  stack (CosmJS + the full proto registry), shared by every app; trimming the registry is a P05 follow-up. Pages are
  lazy chunks (the coin page ≈73 KB gzip).
- **Turborepo still fails with `Exec format error` in this environment**: checks ran through `pnpm -r typecheck`,
  `pnpm --filter … test`, the root `pnpm lint` and `pnpm format:check`.

## P09 · Degen Scan + Faucet — 2026-12-09

### Versions (checked 2026-12-09, `npm view <pkg> version`)

| Package                  | Version        | Note                                                                                |
| ------------------------ | -------------- | ----------------------------------------------------------------------------------- |
| fastify                  | 5.12.8         | faucet service, as in P06; `@fastify/cors` 11.4.3, postgres.js 4.2.0, ioredis 6.1.1 |
| @netlify/functions       | 6.2.0          | types of the Scan OG function (`Config`)                                            |
| @tanstack/react-router   | 1.171.0        | Scan routes, as in P10                                                              |
| @tanstack/react-query    | 5.108.7        | as in P05                                                                           |
| vite                     | 8.4.1          | 8.4.2 is out; kept equal to the workspace (P10)                                     |
| satori / @resvg/resvg-js | 0.64.3 / 2.6.2 | OG renderer through `@degen/ui/og` (P07)                                            |
| Cloudflare Turnstile     | api v0         | explicit-render script, no npm package                                              |
| Prometheus (promtool)    | 3.16.0         | rule tests for the two new faucet alerts, as in P04                                 |

### Decisions

- **Faucet limits are rows keyed `(kind, key)` with conditional upserts over rolling windows (`x` and `address` per
  `FAUCET_COOLDOWN_H`, `ip` per 24 h, `global` per hour), all taken in one transaction before the claim is queued**:
  the block brief names unique keys `(x_user_id, day)` and `(address, day)`; a calendar day lets a user claim at 23:59 and
  again at 00:01, a rolling window does not, and the primary key still makes parallel claims from one X account give
  exactly one success (tested with concurrent claims).
- **One sender at a time under a Postgres advisory lock, batches of up to 50 recipients in one `MsgMultiSend` every
  3 s, sequence through the SDK `TxManager` (re-read and one retry on a mismatch)**: a second instance waits instead
  of double-spending the sequence, and one tx per batch keeps fees and block space small.
- **The hot key is separate from the genesis `faucet` reserve and topped up in 1,000,000 DEGEN steps**
  (`services/faucet/SETUP.md` §2): a leaked hot key loses one top-up, not the reserve.
- **The faucet service sits behind the faucet app's own origin (`/api` through a Netlify proxy, the Vite proxy in
  dev)**: the `degen_session` cookie (`Domain=.<DOMAIN>`) then reaches it without cross-site cookies. The proxy file
  is generated at build time from `FAUCET_SERVICE_URL`, required on Netlify and limited to a bare https origin, so a
  bad value cannot proxy `/api` somewhere else.
- **In dev the faucet app also proxies `/v1` to the API**: localnet serves the API on `127.0.0.1` and the apps on
  `localhost`, two different sites, so the session cookie would not be first-party without it.
- **`FAUCET_MOCK_X` simulates a year-old X account for every session and the service refuses to start with it outside
  `DEGEN_ENV=local`**: the e2e needs X without OAuth, and the flag must never reach a public network.
- **Public `GET /v1/wallets/:addr/meta` (`firstSeen`, `firstFunder`, `txCount`)**: Scan's "Funded by" needs it and
  the internal meta endpoint carries X data that must not be public. 02 §3 and §13 updated.
- **Scan decodes messages from the block's raw tx bytes (chain REST → `decodeTxBytes` → match by hash →
  `decodeMsg`), not from the indexer's summaries**: the page shows exactly what was signed, every field with links;
  summaries remain the fallback when the node has pruned the block. `decodeTxBytes` hashes with noble sha256 so the
  decode subpath does not pull the signing stack.
- **`decodeMsg` returns an "Unknown message / could not be decoded" result when a decoder throws on missing nested
  fields** (SDK change): a malformed tx in a block or a hostile signing request must not take down Scan or the
  wallet's approval screen. Found by rendering every registry type with an empty value.
- **Validator uptime is read from CometBFT `/commit` for each of the last 100 heights (6 in parallel), matched by the
  consensus address (first 20 bytes of SHA-256 of the ed25519 key, WebCrypto)**: the indexer keeps uptime as a
  percentage only, and the map needs per-block signed / missed.
- **CSV export runs in the browser over the activity pages (200 rows per page, 10,000 rows max), amounts as integer
  base units with their denom, every cell quoted and formula-looking cells prefixed with `'`**: exact amounts, no
  server work, no spreadsheet formula injection from token names or summaries.
- **Scan sends no transactions and passes no `appId`**: it is read-only, and `AppId` has no `scan` value.
- **OG cards: a Node Netlify Function renders `/og/{tx|address|token}/{id}.png` with `renderOg`, and an edge function
  rewrites the OG block of `index.html` for those pages**: crawlers run no JavaScript; the edge function imports only
  the dependency-free `src/lib/og.ts` so it bundles for Deno without workspace packages. Misses and API failures get
  the generic card with a 60 s cache so a later share shows the real one. Bundled locally with esbuild and run end to
  end; on Netlify **UNVERIFIED**.
- **Scan page tests run the real router, SDK clients and React Query over an in-memory API built from the P06
  localnet fixtures**: the data path (indexer summary + raw block bytes) is the production one, and the fixtures are
  real chain output.
- **The faucet e2e signs in with a fresh random key each run**: ADR-036 needs no on-chain account, so the test can be
  repeated without waiting out the 24 h cooldown of a fixed test key.

## P12 · Degen Screener — 2026-12-09

### Versions (checked 2026-12-09, `npm view <pkg> version`)

| Package                 | Version | Note                                                                                     |
| ----------------------- | ------- | ---------------------------------------------------------------------------------------- |
| @netlify/functions      | 6.2.0   | types for the OG function (Functions v2: `Request` → `Response`, `config.path`)          |
| @netlify/edge-functions | 4.0.4   | types for the meta edge function (Deno, `context.next()`)                                |
| @playwright/test        | 1.65.2  | as in `infra/localnet` and P10; `PW_CHROMIUM_PATH` when the installed browser differs    |
| tsx                     | 4.23.15 | perf scripts                                                                             |
| @noble/hashes           | 2.5.0   | the perf seeder's marker creator address                                                 |
| vite                    | 8.4.1   | 8.4.2 is out but younger than `minimumReleaseAge`; React 19.3.1, TanStack Router 1.171.0 |

### Decisions

- **`TokenStats` gains optional `volumeBuyQuote`, `buyers` and `sellers` per window (02 §2, `@degen/types` 0.9.0)**:
  the token page needs volume buy/sell and makers buyers/sellers (P12 §2), and the indexer already has the trades
  to count them in the same windows query. Optional, so older payloads and other apps are untouched; the page says
  "appears with the next update" until a stats row carries them.
- **Boost = `MsgFundCommunityPool` with memo extras `{ boost: ta }` (memo `degen:app=screener;v=1;boost=<ta>`)**:
  this is the 02 §1.6 contract from P06 (`MsgSend` to the treasury is blocked). The amount is integer base units
  parsed from the input; the dialog states that boosts never change trending. The API test
  `boosts fill the Top boosted row and never move trending` is the DoD check.
- **Who may edit a profile is decided by the API (creator or `metadata_admin` from the indexer); the UI only hides the
  button using the same rule with `metadata_admin` read from the chain**: the server check is the security
  boundary, the UI rule only avoids a dead button. The e2e asserts both (no button for BOB, 403 for BOB's session).
- **Live table updates subscribe only the rows on screen (≤150 `token:{ta}` per socket) and flush every 250 ms**:
  the hub allows 200 subscriptions per connection (02 §4) and 00 §9.7 asks for batched UI updates.
- **`DataTable` rows are memoized (`TableRow` with handlers behind a ref), and the screener's live merge keeps
  unchanged row objects (`MergeCache`)**: with 500 rows and 200 updates/s the table re-rendered every visible cell
  on every flush. Behaviour is unchanged for other apps; columns now must be memoized with every value their cells
  read (an inline columns array still works, it just re-renders all rows), documented on the component.
- **Row flash is an opacity animation of a tone overlay (`::after`), not a `background-color` animation**: opacity
  runs on the compositor, so many flashing rows cost no style or paint work per frame. Same look (10 % tone fading
  over 600 ms, 03 §5).
- **The live insignia dot glows with `steps(4, jump-none)` timing**: it is an SVG child, which cannot be composited,
  so the smooth `filter` animation forced a repaint and re-layering of the whole page on every frame; under a 500-row
  live table that alone halved the frame rate on a throttled phone. The glow still breathes, with a handful of
  repaints per 2 s cycle. Shared by every app header.
- **Frame rate is measured with our own scripts (`perf:seed` streams synthetic stats through the real Redis → WS hub,
  `perf:fps` counts rAF deltas in Chromium)**: repeatable on any machine with the local stack; the README records
  desktop, phone cards and phone table at 4× CPU. A real-device DevTools recording stays a manual check.
- **The StrictMode socket fix in `@degen/react` is P11's (identical deferred close, landed first)**: P12 found and
  fixed the same dev-only OFFLINE bug in parallel; the merge keeps P11's code and its `provider.test.tsx`, and drops
  P12's duplicate test.
- **The embed is a second Vite entry (`embed.html`) with its own small clients (`credentials: 'omit'`)**: it loads
  the shared UI chunk and the chart but not the app shell, the wallet stack or CosmJS, and it never sends the
  session cookie from a third-party frame. Netlify sends `frame-ancestors *` only on `/embed/*` and
  `frame-ancestors 'none'` on every app route.
- **OG image: a Netlify Function renders the shared `@degen/ui/og` template with satori; meta tags come from an edge
  function on `/t/*`**: crawlers do not run JS, and the edge function only rewrites `<head>` of the SPA shell (escaped
  values, falls back to the plain shell on any error). `@resvg/resvg-js` is listed in `external_node_modules`
  because esbuild cannot inline its per-platform native binding (found by bundling the function like Netlify does).
- **The OG template draws Unicode subscript zero counts (`0.0₅28`) as small regular digits (`ogText`)**: the bundled
  latin font subsets have no subscript glyphs, so satori drew boxes.
- **Price alerts run in the page only (localStorage + Notification API + toast), with no service worker or push**:
  P12 asks for local alerts; the panel says they only ring while a screener tab is open and falls back to in-page
  toasts when notifications are blocked or missing (common in the X in-app browser).
- **The risk tooltips link to `docs` page `products/screener#risk-flags` through `links().docs`**: the page itself is
  owned by P16 (Docs), so the link resolves once P16 publishes that page.
- **E2E lives in `apps/screener/e2e` with its own Playwright config, serves the app on `127.0.0.1`, and has a step in
  `e2e.yml`**: app-local suites avoid editing one shared config while blocks land in parallel (as in P10). The
  local API is `http://127.0.0.1:8080` in `chain.json`, and its `SameSite=Lax` session cookie is not sent from a
  `localhost` page (a different site), so sign-in only sticks when the app runs on `127.0.0.1` too. This affects
  every app in local dev; the fix (one host for apps and API in the local endpoints) is a `chain.json` change for
  the owner of P00 and is recorded in the roadmap notes.
- **Turborepo still fails with `Exec format error` in this environment**: checks ran through `pnpm --filter`
  for each touched package (screener, ui, react, sdk, types, indexer, api), ESLint and Prettier.

## P16 · Hub, Docs, Names — 2026-12-09

### Versions (checked 2026-12-09, `npm view <pkg> version`)

| Package                   | Version | Note                                                                                      |
| ------------------------- | ------- | ----------------------------------------------------------------------------------------- |
| astro                     | 7.4.14  | docs; Sätteri is the default Markdown processor in Astro 7                                |
| @astrojs/starlight        | 0.43.2  | docs theme, sidebar, Pagefind search, Expressive Code                                     |
| @astrojs/markdown-satteri | 0.4.10  | explicit dependency: the docs add an mdast plugin to it; peer of `starlight-openapi`      |
| starlight-openapi         | 0.27.2  | REST reference from the Indexer API OpenAPI document                                      |
| starlight-links-validator | 0.27.1  | broken internal links and anchors fail the docs build                                     |
| @tanstack/react-router    | 1.171.0 | names app, code-based routes, typed `?q=` search (same as P10)                            |
| lighthouse                | 13.7.0  | hub `test:lighthouse` with chrome-launcher 1.2.3 on the Playwright Chromium               |
| @playwright/test          | 1.65.2  | names e2e on localnet; React 19.3.1, Vite 8.4.1, TanStack Query 5.108.7 as in P05/P07/P10 |

### Decisions

- **Hub is a three-page static site (`/`, `/status/`, `/brand/`) rendered to HTML at build time and hydrated**:
  the hero text is the LCP element on a cold mobile load; a client-only SPA could not reach performance ≥ 90 with
  CosmJS in the bundle. Wallet code loads on connect only. Lighthouse (mobile lab): `/` 100/100, `/status/` 99/100,
  `/brand/` 99/100 (performance/accessibility).
- **The topographic hero is generated and painted in a Web Worker on an `OffscreenCanvas`** (main-thread fallback,
  DPR capped at 1.5, static under reduced motion, deterministic grain): drawing on the main thread cost ~300 ms of
  blocking time per load.
- **The boot sequence is a docked panel, not a full-screen overlay**: a blocking overlay pushed Speed Index past 4 s
  and hid the hero; the panel keeps the 03 identity and disappears in ≤ 3 s or on tap.
- **Hub live numbers (coins 24h, swap volume, NFT sales, the feed) are aggregated client-side from existing API lists
  and WS channels with `BigInt` fixed-point sums**: no new endpoint or contract for P16; a server aggregate can
  replace it later without UI changes.
- **The bridge row says "not launched" until the chain answers `/degen/bridge/v1/params`**: x/bridge arrives in P14;
  showing a fake "operational" would break the honesty rules.
- **`peers.json`: the published snapshot wins, otherwise Netlify proxies the live file from `rpc.{DOMAIN}`**
  (generated `_redirects`), as P04 asked; the status page probes every RPC listed there.
- **`serviceUrls('local')` gets gRPC 9090 and faucet 8090 from `LOCAL_PORTS` in `@degen/sdk/health`**: `chain.json`
  has no gRPC or faucet entries and the status page needs them on localnet; remote networks derive them from the RPC
  host and the faucet app URL. A fetch `TypeError` is reported as "unreachable" (CORS and DNS look the same to a
  browser).
- **Names app: the chain is the only judge.** Availability and price come from `Resolve`/`Price`, name rules use
  `isValidName` from the SDK (the per-rule list only explains), record fields are validated one by one through
  `msgs.names.setRecords`, totals are `BigInt` sums of base units. Registration with "set as primary" sends
  `MsgRegister` + `MsgSetPrimary` in one transaction (the P16 "same tx, several msgs" option): one signature, no
  half-done state.
- **`msgs.names.setPrimary` accepts `name: ''`** (removes the primary, as x/names already does per 01 §9) and the
  decoder shows it as "Remove primary name": the names app needs "Remove primary". SDK-only change; the chain
  contract is unchanged.
- **Verified names for the lookalike warning are a curated list in the app** (network name, every app, service
  words): there is no verified-names source in the API yet. Lookalikes match by a confusable skeleton (`deqen`,
  `d3gen`, `rn`→`m`) or one edit for names of 5+ characters; the warning never blocks a claim.
- **Avatars render only while the chain reports `avatar_verified`**: the record keeps the reference, the picture
  falls back to camo as soon as the owner no longer holds the NFT.
- **After a names transaction the app reads the chain at once and refreshes indexer data again 3 s later**: owner and
  expiry come from the chain, lists from the indexer, which trails by a block or two.
- **Names e2e signs with a TEST ONLY local signer that exists only in the `VITE_NAMES_E2E=1` bundle and only for the
  `local` network**: the mnemonic is the public localnet test key, regular builds tree-shake the module (checked),
  and the app runs its real UI and SDK flow against a real chain and indexer.
- **Docs use Sätteri mdast plugins for `{{key}}` placeholders**: Astro 7 replaced remark with Sätteri, so the plugin
  is written against Sätteri's visitor API; it covers text, inline code, code blocks and link targets in `.md` and
  `.mdx`, and an unknown key fails the build. MDX prose uses `{v.key}` because braces are JavaScript there.
- **The documented network is chosen by `DEGEN_ENV` (default testnet), not by the Vite mode**: Astro always builds in
  `production` mode, which `getEnv()` maps to testnet, so a devnet build would silently show testnet values.
  `__DOCS_ENV__` is defined for components and the browser script.
- **Live module parameters are read in the browser through `DegenClient.get*Params`** and shown next to the 01
  defaults; formatting is integer-only. A failed read keeps the defaults and says so.
- **"Run a validator" is generated from `infra/public/RUN_A_VALIDATOR.md` at build time** (P04 owns the text); its
  `<rpc>`-style placeholders become config placeholders and an unmapped one fails the build. Monitoring and double
  signing are anchors into that page, not copies.
- **The REST reference leaves out `/v1/admin/*` and `/v1/internal/*`** and points at the documented API: those routes
  need operator tokens and are not part of the public contract.
- **`check-dist` complements `starlight-links-validator`**: the validator only knows content pages, so the script
  checks every root-relative link and asset in the final HTML (OpenAPI pages, Typedoc folder included), leftover
  placeholders, config values, the TESTNET strip and the footer on every page.
- **Docs are dark only** (`ThemeSelect` removed, theme pinned): Trench Ops has a single dark theme (03 §2).
- **No social links in the docs and hub footers while `brand.x` / `brand.telegram` are placeholders**: linking to
  `<handle>` would be a dead link; they appear once the freeze list fills them in.
- **Shared-package edits kept minimal and additive**: `@degen/ui` exports `tokens.css` and `fonts.css` (the docs theme
  imports them instead of the whole component stylesheet) and fixes the top bar on narrow screens (the network pill
  rule lost to `.dg-netpill` on specificity, the app name now truncates instead of overlapping the switcher);
  ESLint ignores `**/.astro/`, Prettier ignores generated docs inputs and `**/.tmp/`.
- **"Names shown in Pump and Scan" is UNVERIFIED**: those apps are not built yet (P11, P09). Apps show it by passing the
  primary name from `useName` (`@degen/react`) to `AddressLabel` (`@degen/ui`), as the hub and the names app do; the
  e2e checks the chain reverse lookup and the indexer record instead.
- **Turborepo still fails with `Exec format error` in this environment**: checks ran per package
  (`pnpm --filter … typecheck|test|build`), repo-wide ESLint and Prettier.

## P08 · Degen Wallet (web + extension) — 2026-12-09

### Versions (checked 2026-12-09, `npm view <pkg> version`)

| What                                            | Version                   | Notes                                                                                      |
| ----------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------ |
| `wxt` / `@wxt-dev/module-react`                 | 0.21.5 / 1.2.2            | MV3 build, `imports: false` (no auto-imports), `minimum_chrome_version` 116                |
| `@tanstack/react-router`                        | 1.171.0                   | code-based routes; hash history in extension pages, browser history on web                 |
| `qrcode` / `jsqr`                               | 1.5.4 / 1.4.0             | Receive QR as an SVG data URL; QR scan fallback when `BarcodeDetector` is missing          |
| `@playwright/test`                              | 1.65.2                    | extension E2E (`channel: 'chromium'`, `CHROMIUM_PATH` for a preinstalled browser)          |
| `@resvg/resvg-js`                               | 2.6.2                     | extension and favicon PNGs from the insignia SVG (`pnpm --filter @degen/wallet-ext icons`) |
| `fake-indexeddb`                                | 6.2.9                     | tests of the IndexedDB vault and the session key holder                                    |
| `vite` / `tailwindcss` / `@vitejs/plugin-react` | 8.4.1 / 4.3.5 / 6.3.1     | 8.4.2 is out; the monorepo stays on one Vite version, bump it repo-wide                    |
| React / TanStack Query / CosmJS                 | 19.3.1 / 5.108.7 / 0.39.0 | as in P05                                                                                  |

### Decisions

- **One engine for both apps behind a JSON-only `WalletBackend`** — the web page calls `WalletEngine` directly, the
  extension pages call the same interface over a `chrome.runtime` Port (`serveUiPort` / `createRuntimeBackend`). Every
  screen lives once in `@degen/wallet-core/ui`; the apps only pick storage, transport and layout.
- **The extension engine runs in the service worker, no offscreen document** — MV3 stops the worker after ~30 s idle and
  memory is lost. The unlocked session is kept in `chrome.storage.session` sealed with AES-GCM under a non-extractable
  `CryptoKey` stored in the extension's IndexedDB (P08 §6: no plaintext key in `storage.session`). `autoLockAt` is
  bound as AAD, so a tampered deadline drops the session; lock and reset rotate the key, so an old blob is useless.
  An offscreen document would keep the key in memory longer but adds a second always-on context for no security gain.
- **Auto-lock on `chrome.alarms` plus an in-memory timer** — the alarm fires even when the worker was stopped (the
  background calls `engine.checkAutoLock()`), the timer is exact while it is awake. Activity from open wallet pages
  touches the deadline at most every 20 s.
- **Provider transport: MAIN-world inpage script + ISOLATED relay + one Port per page** — no `<script>` injection and no
  `web_accessible_resources`. The relay accepts only `event.source === window` with the page's own origin, pins the
  page's random channel from its first message, caps ids at 64 chars and params at 256 KiB. The background takes the
  origin from `port.sender` (top frame, http/https only), never from a message. The relay posts `content-ready` on
  start and the page repeats its hello, because the two scripts' order is not guaranteed.
- **A connected page keeps its Port open (and the worker awake)** — events (`accountChanged`, `disconnect`,
  `chainChanged`) must reach connected pages, and Chrome keeps a worker alive while a Port is open. Pages that never
  connected open a Port lazily on their first call only.
- **Approval window: one `chrome.windows` popup for the whole queue** — the user closing it rejects the requests it
  showed with `4001`. A request that arrived within 1.5 s before the close reopens the window instead (a race the E2E
  run found: the window was closing itself as a new request came in).
- **Manifest permissions are only `storage` and `alarms`; host permissions are the endpoints of every environment from
  `@degen/config` plus the project domain** — the user can switch networks in Settings, so all environments (including
  the localnet's 127.0.0.1) are declared up front instead of asking at runtime. Custom nodes use
  `optional_host_permissions`, asked when the user saves one.
- **Every extension build ends with a bundle check** (`scripts/check-bundle.ts`) — fails on `eval(...)` calls,
  `new Function`, remote scripts, any three consecutive words of a public test mnemonic, or a manifest whose
  permissions, hosts or CSP differ from the reviewed ones. A method named `eval` in `@noble/curves` is allowed (method
  definitions are told apart from calls).
- **The extension version is the SDK version** — WXT reads `packages/sdk/package.json`; `apps/wallet-ext/package.json`
  carries the same number and a test keeps them in step (P08 §5).
- **Web wallet: encrypted vault in IndexedDB, the decrypted key only in page memory** — a reload or a closed tab locks
  the wallet. That is the price of not having an extension; onboarding says "Browser wallet — use the extension for
  daily use".
- **The popup provider protocol (`degen-web-wallet` v1) is defined in `@degen/sdk/wallet` and re-exported by
  wallet-core** — the dApp side and the wallet side share one set of types. The popup says `ready` only once a wallet
  exists (onboarding happens in that window first), answers only `window.opener` at exactly `?origin=`, and needs
  `Cross-Origin-Opener-Policy: unsafe-none` to keep `window.opener`.
- **`signAndBroadcast` resolves right after CheckTx (`height: null`)** — the approval window closes as soon as the tx
  is accepted; inclusion is the SDK adapter's job (it waits on `tx:{hash}`), as in Keplr's flow. Recorded in 02 §5.
- **Provider error codes became a shared const (`PROVIDER_ERROR_CODES` in `@degen/types` 0.10.0)** — the SDK adapter, the
  wallet and dApps match on the same numbers, including the new `4002` (request expired after 5 minutes).
- **Balances fall back to chain REST and poll every 8 s while the indexer WS is not open** — the wallet stays usable
  on a localnet without the data profile or during an indexer outage; portfolio, NFTs and activity show their error
  states instead of stale data.
- **QR scanning on the web only** — extension popups cannot reliably hold a camera permission. `BarcodeDetector` where
  available, otherwise `jsqr` loaded on demand (48 KB gzip, not in the main chunk).
- **A malformed message in a signing request shows as `danger` "Unknown message"** — the decode-screen test renders
  every type URL; a swap without its coin used to crash the review. P09 made `decodeMsg` return an undecodable
  message instead of throwing, which is the safer result for a wallet than a half-filled swap, so P08 dropped its own
  label fix and the test now checks that a malformed swap gets the red warning.
- **Localnet builds use the Vite/WXT mode `development`** — Vite reserves the mode name `local`; `@degen/config`
  already maps `development` to `local`.
- **The web bundle's main chunk is 548 KB gzip, almost all of it the SDK registry (cosmjs-types + chain types)** — it
  loads once and is cached; splitting the registry per module is an SDK-level change, proposed for a P05 follow-up.
- **ESLint: `packages/wallet-core` joined the React hooks and raw-colour rules; `.output/` and `.wxt/` are ignored** —
  wallet-core holds UI code like an app.
- **Turborepo still fails with `Exec format error` here** — checks ran through `pnpm -r typecheck`, per-package
  `vitest run`, the root `pnpm lint` and Prettier on the changed files.

## P17 · Quests (testnet campaign) — 2026-12-14

### Versions (checked 2026-12-14, `npm view <pkg> version`)

| What                                        | Version                           | Notes                                                                               |
| ------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------- |
| `@netlify/functions`                        | 6.2.0                             | 7.0.0 is out; kept the workspace version (P09/P12) so every app builds the same way |
| `postgres` (postgres.js)                    | 4.2.0                             | 4.3.0 is out; kept the workspace version (P06, localnet)                            |
| `@tanstack/react-router`                    | 1.171.0                           | latest; code-based routes                                                           |
| `vite` / `@playwright/test`                 | 8.4.1 / 1.65.2                    | 8.4.3 and 1.66.0 are out; the monorepo stays on one version of each, bump repo-wide |
| React / TanStack Query / zod / lucide-react | 19.3.1 / 5.108.7 / 4.6.7 / 1.88.0 | as in the other apps                                                                |
| Supabase                                    | Postgres only                     | no `@supabase/supabase-js`: the functions talk SQL through the pooler               |

### Decisions

- **The sites reference files (`02-x-login-reference.md`, `03-supabase-reference.md`, `04-tasks-referrals-rewards.md`)
  were not in the project files** — the block follows the P17 brief, 02 §6/§12.1 and the providers' public docs, as P06
  did for X login. Anything those files would have pinned (dashboard labels, pooler details) is marked UNVERIFIED in
  `apps/quests/SETUP.md`.
- **The functions reach Supabase Postgres with postgres.js through the transaction pooler (`prepare: false`), not with
  supabase-js** — the functions are the only database client; there is no Supabase key in the app or the functions,
  RLS is on with no policies and `anon`/`authenticated` have no grants (`quests_lockdown()`), so the public REST API
  sees nothing even if the anon key leaks.
- **Credit logic lives in SQL functions (`security definer`), the TypeScript only orchestrates** — `credit`,
  `complete_quest`, `qualify_referral`, `daily_checkin`, `claim_badge` each run in one statement with row locks, and the
  ledger's unique `idempotency_key` (`quest:<addr>:<quest>[:<n>]`, `daily:<addr>:<date>`, `ref:<referred>`) is the last
  line: parallel or repeated requests credit once (SQL tests). `complete_quest(p_seen)` also stops a repeatable quest
  from being credited twice off one check.
- **The session is the API's `degen_session` cookie, checked with the shared `SESSION_SECRET`** — the pure cookie code
  moved to `services/shared/src/session-cookie.ts` (re-exported by `session.ts`), so the functions bundle without
  ioredis. Known gap: the functions cannot see the API's Redis revocation list, so a session signed out on the API
  stays valid in Quests until it expires (max `SESSION_TTL_MS`). Calling `/v1/auth/me` per request would spend the
  API's public rate limit; acceptable for a points-only testnet campaign.
- **X data comes from the internal address meta (`x.id`, handle, account age, followers), not from `/v1/auth/me`** —
  it has the X user id (one X account, one profile: `X_TAKEN`) and the numbers the referral rules need.
- **Verification types: `onchain`, `meta`, `timer`, `link`, `invite`, `daily`** — `meta` was added for Link X and Get test
  DEGEN (address meta, no indexer quest type). Timers live on the server (`opened_at`, first open counts), so a client
  cannot shorten the wait. `link` quests check the post URL's handle against the linked X account and allow one post
  per completion; without stored X tokens the post itself is not read (the URL is the evidence).
- **`since` is the season start (or the last completion of a repeatable quest), `minTrade` comes from `app_config`** —
  activity before the season does not count, and small trades do not farm volume quests; the indexer already drops
  trades in the trader's own coins. `stake` and `validator_active` get neither (current state).
- **Badge mints are taken off the "Mint an NFT" count** — x/nftlaunch admin mints land in the indexer as mints to the
  holder, so claiming a badge would otherwise complete that quest for free. The functions subtract the caller's badge
  mints in the quest window and drop their tx hashes from the evidence.
- **Anti-sybil = hold, not ban** — an address whose first funder funded more than `sybil_max_funded` addresses
  (faucet addresses and an allowlist excepted) is flagged once; its on-chain quests answer `REVIEW`, it is off the
  leaderboard and its referral does not qualify until an operator runs `admin review <addr> ok`. Rate limits are
  fixed windows in the database (address and an HMAC of the IP), because functions keep no memory between calls.
- **Referral reward = the active `invite` quest's reward, else `ref_reward`; qualification needs X age ≥ 30 d,
  ≥ 10 followers and 5 on-chain quests** — the code binds only at profile creation, so a later link never moves an
  invitee.
- **Daily multiplier in integer tenths: `floor(reward × min(10 + streak − 1, 20) / 10)`** — no floats; rounding favors
  the protocol. Leaderboard ties go to whoever reached the score first (`updated_at`).
- **Badges: one soulbound x/nftlaunch collection per badge, created by the minter key with a salt derived from the badge
  id** — `transferable=false` makes the ante reject transfers (e2e: `nftlaunch` 19), `admin_mint=true` with no phases
  means only the minter mints. `badges:create` is re-runnable: the deterministic salt finds an existing collection.
- **Minting: claims queue in `badge_claims`, one minter at a time through a lease row (`minter_lease`)** — advisory
  locks do not survive the transaction pooler. A claim tries to mint inline (7 s budget) and the scheduled function
  finishes the rest every minute. `queued → sending (tx hash written before the broadcast) → minted | failed`; a batch
  of up to 100 recipients refused by the chain is retried one claim per tx, 3 attempts each; a `sending` row older
  than 90 s is checked by its hash before any retry, so a slow inclusion is never minted twice.
- **Badge art and metadata are served by the function (`/api/badges/:id/image.svg`, `meta.json`, `<n>.json`)** — no
  media bucket needed; SVG with escaped text and a `default-src 'none'` CSP. On localnet the on-chain URIs point at the
  testnet host because x/nftlaunch accepts only `https`/`ipfs` (01 §10).
- **Quest texts take `{display}` and `{codename}` from `@degen/config`; action links are symbolic** (`app:<app>/<path>`,
  `quests:<path>`, `x:follow`, `x:repost:<id>`, `x:quote`, `brand:telegram`, or an https URL) and resolve per network
  with `?ref=quests`. A link that resolves to a placeholder (`brand.x`, `brand.telegram` are still `<handle>`/`<group>`)
  hides its quest instead of showing a dead button.
- **Netlify Functions vs the API's `INTERNAL_ALLOWED_IPS`** — Netlify's egress IPs are not fixed on standard plans
  (UNVERIFIED), so SETUP §3 gives two options: open the allowlist and rely on a long `INTERNAL_TOKEN`, or a fixed-IP
  egress. No contract change.
- **Local dev runs the functions inside Vite (`tools/dev.ts`)** — same router as the Netlify Function, a timer instead of
  the scheduled function, `/v1` proxied to the local API so the session cookie is first-party. No Netlify CLI.
- **The e2e signs in the browser with a TEST ONLY in-memory signer that exists only in the `VITE_QUESTS_E2E=1` bundle**
  (as in the names app) and simulates X OAuth by writing the `x_links` row the API's callback writes. Everything else
  (ADR-036, cookie, functions, indexer checks, mint) runs for real on localnet.
- **The genesis "campaign" allocation is not paid out by P17** — points are "no promised value"; the allocation stays
  with the operations key and any later use is a separate decision.
- **Local stack note** — `pnpm dev:stack` could not build the indexer/API images here (the containers do not trust the
  sandbox's TLS proxy), so the e2e ran against `degend` from `make -C chain build` plus the indexer and API started with
  `tsx`, on the compose Postgres and Redis. CI uses the regular `pnpm dev:stack`.

## P13 · Degen Terminal — 2026-12-14

### Versions (checked 2026-12-14, `npm view <pkg> version`)

| What                                     | Version                    | Notes                                                                        |
| ---------------------------------------- | -------------------------- | ---------------------------------------------------------------------------- |
| React / TanStack Query / TanStack Router | 19.3.1 / 5.108.7 / 1.171.0 | latest; same as the other apps                                               |
| `@tanstack/react-virtual`                | 3.14.32                    | 3.14.34 is out (patch); the monorepo keeps one version, bump it repo-wide    |
| `zustand` / `@noble/curves`              | 5.1.0 / 2.5.0              | latest; noble generates the trading wallet keys                              |
| `vite` / `vitest` / `tsx`                | 8.4.1 / 5.1.2 / 4.23.15    | 8.4.3 and tsx 4.23.16 are out; repo-wide bumps, as noted in P08              |
| `@playwright/test`                       | 1.65.2                     | 1.66.0 is out; kept in step with the other apps and the preinstalled browser |
| `lucide-react`                           | 1.88.0                     | 1.91.0 is out; kept in step with `@degen/ui`                                 |

### Decisions

- **Trading wallets: one AES-GCM envelope per wallet under one terminal password, in IndexedDB** — `@degen/sdk/crypto`
  (PBKDF2-SHA256, 600 000 iterations, WebCrypto) so unlocking 5 wallets takes one password and no extra library. The
  decrypted keys live only in the tab's memory: lock, auto-lock (default 15 min without activity) and reload drop them;
  there is no cross-tab unlock on purpose. A forgotten password can only erase the vault (typed `ERASE`).
- **The main wallet never trades; its ADR-036 session only syncs `/v1/me/*`** — deposits and withdrawals are plain
  `MsgSend`s between the main address and the trading wallets. At sign-in the server's terminal settings win, tracked
  wallets and the watchlist are merged (union), and later changes are written back after 800 ms.
- **A click quotes from memory: `FastRouterSource`** — the router reads curves and pools from the live stream the page
  already has (`pulse:*`, `token:{ta}`, `pool:{id}`), router params are cached and refreshed in the background every
  60 s, and `initial_real_token` is derived from live reserves (`initial_virtual_token − v_token + r_token`) until the
  exact value arrives from chain. A stale snapshot can only make the chain refuse the trade (min out), never fill worse
  than the slippage. Measured on localnet: click → sent p50 70 ms, p95 119 ms (budget 150).
- **Optimistic trades are matched by tx hash** — a pending trade enters the feed and the position at once and is
  replaced by the indexer's trade with the same hash from `trades:wallet:{addr}`; a refused tx removes it, an included
  tx the indexer never reports is dropped after 20 s.
- **Positions are folded in the browser with the indexer's algorithm** — average cost and realized PnL from the wallet's
  trades (tested to the base unit against `services/shared/calc.ts`), plus pending trades, reconciled to the chain
  balance only when nothing is pending and the balance is newer than the last trade. No new endpoint, and the position
  moves in the same frame as the trade.
- **Portfolio value history is rebuilt client-side in a Web Worker** — current balances walked back through the
  wallet's activity (bank deltas) and the fees it paid as signer, valued with candles (15 m for 24 h, 1 h for 7 d).
  An indexer endpoint for value history would be cheaper for long histories; proposed for the backlog.
- **"Sell initials" is an exact-out sell of the cost basis** — it is refused per wallet when the needed tokens exceed
  the balance (the position is worth less than it cost) instead of selling everything.
- **Multi-wallet buys split in BigInt, the remainder one base unit at a time to the first wallets** — the parts always
  sum to the amount; a wallet that cannot pay its part plus 0.05 DEGEN for fees is skipped with a message.
- **Pool slippage is its own setting (`TerminalSettings.slippagePoolBps`, default 3 %)** — P13 §3 asks for 10 % on the
  curve and 3 % in a pool. Optional field, so older clients and the P06 API data stay valid; `@degen/types` 0.12.0,
  02 §2, §3, §13.
- **Per-column Pulse config lives in `TerminalSettings.pulseFilters` as `{ new|stretch|migrated: { filters, preset } }`**
  — the field was free-form JSON already (4 KB cap); no contract change. The API subset of the filters goes to
  `GET /pulse`, the rest is applied in the browser to the snapshot and to every live upsert.
- **Subscription budget per tab (WS limit 200)** — tracked wallets ≤ 100, level alerts ≤ 20, trading wallets 2 channels
  each, plus Pulse and the open token. BOOSTED tags come from one `GET /boosts?limit=100`.
- **Hotkeys and the execution sound are off by default** — a stray key must never trade; keys typed into a field and
  key repeat are ignored.
- **The connect dialog replaces a deposit or withdraw dialog and hands it back** (`connectFrom`) — floating-ui marks
  everything outside an open modal inert, so a second modal opened on top of the wallet dialog could not be clicked.
  The E2E found it.
- **Latency overlay behind `?debug=1`** — p50/p95 per budget line over the last 50 trades, with `data-*` numbers the
  E2E writes to `test-results/latency.json`.
- **Pulse load test on the SDK mock indexer and a production build** — `perf:pulse` routes the page's API and WebSocket
  to an in-process mock (so the local stack can keep running) and pushes 20 trades/s as `pulse:{col}` upserts onto
  210 cards: 60 fps, no long tasks in headless Chromium. Real phones are UNVERIFIED.
- **`@degen/ui` additions** — `CandleChart` takes `priceLines` (avg entry) and tagged circle markers (tracked wallets in
  the tracker palette); new `BoltIcon` for quick-buy buttons (no emoji, no brand icons).
- **Turborepo still fails with `Exec format error` here** — checks ran through `pnpm --filter`/`pnpm exec`: typecheck,
  ESLint, Vitest in apps/trade, packages/ui and services/api (integration tests on a local postgres and redis), the E2E
  and `perf:pulse` against a localnet built from source.

## P15 · Degen Market (NFT launchpad + marketplace) — 2026-12-14

### Versions (checked 2026-12-14, `npm view <pkg> version`)

| What                                 | Version                        | Notes                                                                 |
| ------------------------------------ | ------------------------------ | --------------------------------------------------------------------- |
| `fflate`                             | 0.8.4                          | zip of up to 1,000 images read in the browser (`unzip`, async)        |
| `@tanstack/react-virtual`            | 3.14.32                        | 3.14.34 is out; the monorepo stays on one version, bump it repo-wide  |
| `@tanstack/react-router` / `zustand` | 1.171.0 / 5.1.0                | latest; the sweep cart is a persisted zustand store                   |
| `lucide-react`                       | 1.88.0                         | 1.91.0 is out; same version as the other apps                         |
| `@playwright/test`                   | 1.65.2                         | 1.66.0 is out; same version as the other apps (`PW_CHROMIUM_PATH`)    |
| `vite` / `tailwindcss` / React / TS  | 8.4.1 / 4.3.5 / 19.3.1 / 5.9.3 | as in P08 (8.4.3 is out, bump repo-wide)                              |
| `@degen/types`                       | 0.13.0                         | NFT windows, holders, history, allowlists, collection upload (02 §13) |

### Decisions

- **Phase states and timers run on chain time, not the device clock** — every `status` sample gives
  `blockTime - receivedAt`; the clock offset is the largest of the last 8 samples (the freshest block
  is the closest to the truth, a late WS frame only makes the offset smaller). A phone with a wrong
  clock still sees "Mint not live" until the chain's block time passes the phase start (start
  inclusive, end exclusive, as in 01 §10).
- **Allowlists are found by root** — `POST /v1/media/collection` stores each list content-addressed
  (`nft_allowlists`, `{NFT_URI_BASE}/allowlists/{root}.json`) and `GET /v1/nft/allowlists/:root`
  serves it, so the mint page needs nothing but the on-chain phase. The app checks the root it
  computes against the chain before it builds a proof; a creator who keeps the list elsewhere can
  give minters the JSON file, which the mint page loads instead.
- **Metadata documents carry the public image URL** (`{NFT_URI_BASE}/{sha256}.webp`), never the
  upload URL — the same immutable base as the on-chain URIs, so metadata outlives a change of the
  API host. `NFT_URI_BASE_URL` must be https (the chain allows only https and ipfs URIs).
- **Localnet media: stored display URLs stay canonical; only fetches are redirected** — on localnet
  the chain holds `https://media.{DOMAIN}/…` URIs that nothing serves publicly. The indexer reads them
  from `NFT_URI_READ_URL` (compose: `http://api:8080/media`) and the app shows them from
  `{local api}/media/…`. Rewriting the stored URL with the fetch alias would have stored the
  container-network host, which no browser can reach.
- **One sign-in per deploy** — the wizard's uploads all run from the closure of the click, which
  still saw "no session"; every upload signed in again and the e2e hit the API's 30 per minute
  auth limit at item 15. `useEnsureSession` now reads the live session, shares one in-flight
  sign-in between concurrent uploads and remembers it until the session query shows it.
- **Uploads are resumable** — art uploads run 4 at a time and are cached per file; a failed deploy
  shows the step it stopped at and "Retry deploy" continues from there with the same salt, so the
  collection address does not change between attempts. SVG art is rasterized to WebP (1024 px) in
  the browser and never uploaded or embedded as SVG.
- **Reveal later keeps the metadata folder URI in the creator's browser** — the art folder is
  published at deploy under a random 128-bit path and only its placeholder goes on chain; the
  creator panel pre-fills Reveal from `localStorage` and also accepts any base URI. The folder is
  unlisted, not secret: anyone who learns the URL can read it before the reveal (stated in the
  wizard; real hidden reveals need a commit-reveal scheme, backlog).
- **Buying always re-reads the listings from the chain** — `useCheckout` reads every listing of the
  cart from REST before signing; if any was sold, cancelled, repriced or expired the cart is rebuilt
  and shown again, otherwise one `MsgBuy` carries up to 20 ids with `max_total` = the shown total,
  so the sweep is all or nothing and can never cost more than what the user saw.
- **Bulk actions are one tx** — list many = several `MsgList`; a relist = `MsgCancelListing` +
  `MsgList` in one tx; "Cancel all" sends chunks of 50 messages per tx to stay under the gas ceiling.
- **The price range filter runs on the loaded pages** — the items API filters by traits and Listed
  only server-side; the range is applied to the listings in memory, with "Load more" pulling further
  pages. A server-side price filter is a P06 follow-up if collections grow beyond a few thousand
  listings.
- **Own SVG charts, two panels on one time axis** — floor (step line) and volume (bars) are separate
  panels with one y-axis each instead of a dual-axis chart; the listing histogram bins prices with
  `bigint` arithmetic. No chart library: three small charts did not justify one.
- **The lookalike check is a copy of Pump's** — the fold table and skeleton from `apps/pump` compare
  a collection's name with verified ones ("Possible imitation"). Moving it to `@degen/ui` is a
  follow-up once a third app needs it.
- **New read routes instead of client-side joins** — `activity?nft=` (one item's history) and
  `GET /wallets/:addr/nft-activity` (profile Activity) with indexes on `nft_activity`; collection
  `stats.windows` (h1/h24/d7), holders and history are computed by the indexer's stats worker.
- **Collection banners live in the API** (`PUT /v1/nft/collections/:addr/profile`, creator session)
  — x/nftlaunch has no banner field and a banner is presentation, not on-chain state.
- **Rate limits** — 1,000 NFT image uploads and 10 collection publishes per address per hour, on top
  of the per-IP limits: a 1,000-item drop fits in one hour, a script cannot fill the bucket.
- **Turborepo still fails with `Exec format error` here** — checks ran per package (`tsc`, `vitest`,
  `eslint`) and Prettier on the changed files.

## P14 · Degen Bridge — 2026-12-14

### Versions (checked 2026-12-14: `npm view`, GitHub releases, Docker Hub tags)

| What                                          | Version                 | Notes                                                                                   |
| --------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------- |
| Cosmos SDK / Go                               | 0.53.9 / 1.26.11        | unchanged from P01; x/bridge adds no Go dependency                                      |
| Foundry (`forge`, `anvil`, `cast`)            | 1.7.1                   | latest; CI installs it with `foundry-rs/foundry-toolchain@v1`                           |
| solc                                          | 0.8.30                  | pinned in `foundry.toml`; the newest one the Foundry 1.7.1 profile and OZ 5.6.1 accept  |
| `@openzeppelin/contracts`                     | 5.6.1                   | latest; from npm (no git submodule)                                                     |
| Anchor / Solana (Agave) toolchain             | 0.32.1 / 2.3.0          | latest Anchor; built in `solanafoundation/anchor:v0.32.1`                               |
| `viem`                                        | 2.58.13                 | latest; EVM side of the app, the attester and the stand                                 |
| `@solana/kit`                                 | 8.6.0                   | latest; Solana side (no `@solana/web3.js` v1)                                           |
| `litesvm`                                     | 1.6.4                   | latest; in-process SVM for the program tests                                            |
| `@wallet-standard/app` / `base`               | 1.1.1 / 1.1.1           | latest; Solana wallet discovery                                                         |
| `@noble/curves` / `@noble/hashes`             | 2.5.0 / 2.5.0           | latest; viem and ox keep their own 1.9.1 / 1.8.0 through scoped overrides (below)       |
| `tsx` / `vitest` / `vite`                     | 4.23.15 / 5.1.2 / 8.4.1 | in step with the rest of the monorepo (newer patches exist; repo-wide bumps, as in P08) |
| Prometheus (promtool for the new alert rules) | 3.16.0                  | same as P04                                                                             |

### Decisions

- **Federated lock-and-mint with a 2-of-3 attester set, testnet only** — the P14 brief. Every screen, README and the
  runbook say "Testnet bridge operated by a federated set of attesters. Do not send mainnet assets."; no text promises
  mainnet-grade security. The mainnet path (IBC, Hyperlane or an equivalent, after an audit) stays in the backlog.
- **Votes are keyed by `(chain, origin_tx_id, event_index)` and carry a payload hash** — a replayed or re-observed
  deposit lands on the same key, so it can mint at most once (`ErrAlreadyProcessed`), and only `threshold` identical
  hashes count: a faulty attester produces `EventInboundConflict` instead of a mint.
- **Over-limit deposits queue instead of failing** — a deposit is already locked on the origin network, so refusing it
  would strand funds. Inbound mints past the rolling 24 h window become `INBOUND_STATUS_QUEUED`; the EndBlocker mints
  them FIFO per asset, at most 50 per block, each in a cached context (a failure never halts the chain). A deposit larger
  than the whole daily limit mints alone once the window is empty. Outbound burns past the window fail
  (`ErrLimitExceeded`): nothing has moved yet.
- **Rolling window on chain, fixed 24 h bucket on the contracts** — x/bridge keeps one window entry per transfer (pruned
  from the oldest end, O(expired) per update) because it is the primary limit and must be exact. The EVM contract and the
  Solana program only need a cheap second line against a compromised attester majority, so they keep a bucket that
  resets 24 h after its first release.
- **Registered assets are fixed and cannot be removed** — the wrapped token's TA comes from
  `sha256("bridge:" + origin_chain + ":" + origin_address)`, so origin, symbol, name and decimals are part of its
  identity; removing an asset would strand wrapped tokens in circulation. Governance disables an asset instead.
- **x/token `MsgBurn` refuses bridge tokens** — a plain burn would destroy a claim on locked collateral and break the
  `bridge/supply` invariant; wrapped tokens leave only through `MsgBridgeOut`.
- **The chain verifies release signatures** — `MsgSubmitOutboundSig` checks each signature against the attester's
  current EVM or Solana key before storing it, so a relayer reading `Query/Outbound` never submits garbage, and a payload
  the chain computes (`release_payload`) is compared with the attester's own computation before signing (a mismatch is
  counted, never signed).
- **Solana releases verify ed25519 through the `Ed25519Program` instruction and instructions-sysvar introspection** —
  the runtime verifies the signatures (no ed25519 math inside the program); the program only checks that the instruction
  right before `release` holds distinct current attesters over exactly the expected message, with every offset pointing
  into that same instruction, so signatures cannot be borrowed from elsewhere. A `Released` PDA per `outbound_id` blocks
  replays.
- **No forge-std: a vendored minimal `Vm` interface** — the EVM project builds from npm packages alone (OpenZeppelin
  from npm, no git submodules), which keeps CI and offline builds simple. Tests cover unit, fuzz (signatures, replays,
  limits) and an invariant suite.
- **Program tests run in LiteSVM, plus `cargo test`** — an in-process SVM gives deterministic, fast tests of every
  instruction with real SPL Token accounts, without a validator; the E2E stand runs the same program on
  `solana-test-validator`.
- **Scoped noble overrides** — the repo pins `@noble/curves` / `@noble/hashes` 2.5.0, but viem and ox import the v1 entry
  points (`@noble/hashes/sha3`); `viem>@noble/*` and `ox>@noble/*` keep their v1 copies so both stacks load.
- **The Solana watcher walks deposit receipts by nonce** — the program writes a receipt PDA per deposit nonce, so the
  attester scans nonce by nonce at `finalized` and finds the creating transaction for each, instead of trusting log
  subscriptions that can drop messages. A missing receipt stops the scan at that nonce (no gaps).
- **Relaying: a primary relayer by `outbound_id mod N`, the others after a grace period** — every attester can relay,
  but only one pays gas in the normal case; if it is down, the others step in after `RELAY_GRACE_MS` (60 s, 5 s on the
  stand). A release that is already done is detected (`AlreadyReleased` / the PDA) and counted as `already`.
- **Reconcile and auto-pause every 5 minutes** — vault or contract balance ≥ wrapped supply per asset; a shortfall pauses
  Degen (guardian `MsgPause`), the EVM contract and the Solana program from the instance that holds the guardian keys, and
  raises `DegenBridgeReconcileMismatch`. Unpausing is always manual (runbook).
- **Gas ceilings measured, then seeded in the SDK** — the attester's first vote could land on a gas estimate learned from
  a vote that did not mint, and run out of gas on the minting one. The Go integration test asserts ceilings
  (SubmitInbound 250 000, SubmitOutboundSig 150 000, BridgeOut 250 000; measured 170 264 / 83 727 / 147 014) and the
  SDK `DEFAULT_GAS` starts from them.
- **Gauges with amounts are alerting-only** — `degen_bridge_gas_balance` and `degen_bridge_reconcile_margin` export base
  units as Prometheus floats for thresholds; every decision (reconcile, auto-pause) is made in `BigInt` inside the
  service.
- **Activity rows for end-blocker mints** — queued deposits mint without a transaction, so the indexer builds their
  `bridge_in` rows from block-level events (`txHash ''`, id `{height}:{txCount}:{n}`, sorted after the block's
  transactions) and takes the amount from the event, since there is no message bank delta to read.
- **App: wallets by name only, `signTransaction` first, exact approvals** — EVM wallets come from EIP-6963 and Solana
  wallets from the Wallet Standard; rows show the announced name, cleaned, with no logos or hardcoded brands. On Solana
  the app asks the wallet only to sign and sends through the configured cluster RPC, so a wallet set to another cluster
  cannot send to the wrong network. ERC-20 deposits approve exactly the amount. MAX keeps a native fee reserve
  (`GAS_RESERVE`, 0.001 ETH / 0.01 SOL, TUNE).
- **E2E stand: 0.3 ETH daily window** — small enough that one run covers "fits", "withdrawal refused over the window" and
  "deposit queued" in sequence. The stand's keys and program keypair are TEST ONLY and live in the repository.
- **The stand's anvil has no compose health check** — the stand-in images used here have no CA bundle for `cast`, and
  the attesters retry their RPC anyway; they depend on `service_started`. `STAND_BUILD=false` reuses prebuilt attester
  images.
- **Devnet program id through a `devnet` cargo feature at deploy time** — the committed `declare_id!` is the stand's
  TEST ONLY id; `services/bridge-attester/SETUP.md` §4 adds the devnet id under a feature so local builds keep working.
- **Base Sepolia and Solana devnet deployments and the first public round trip are UNVERIFIED** — this environment has
  no funded devnet keys and no route to those RPCs; the procedure is in `services/bridge-attester/SETUP.md` §3–§8 and the
  test USDC addresses in `bridge.json` come from the public docs.
- **IBC (optional phase 2) is deferred** — the federated bridge is the M3 scope; `ibc-transfer` to a public Cosmos
  testnet with a Hermes config moves to the backlog next to the mainnet bridge path.
- **`@degen/types` 0.14.0** — 0.13.0 went to P15 (merged first); the P14 contract changes are docs plus a
  doc comment on `Activity.txHash`.

## P19 · Security review, load and launch (M2) — 2026-12-14

### Versions (checked 2026-12-14 against the advisory databases)

| What                                    | Version          | Notes                                                                                |
| --------------------------------------- | ---------------- | ------------------------------------------------------------------------------------ |
| Cosmos SDK                              | 0.53.9           | unchanged; GHSA-p22h-3m2v-cmgh (validator rewards overflow, ≤ 0.53.2) does not apply |
| CometBFT                                | 0.38.27          | unchanged; GHSA-c32p-wcqj-j677 (BFT time, fixed in 0.38.21) does not apply           |
| ibc-go / Go                             | 10.7.0 / 1.26.11 | unchanged                                                                            |
| pgregory.net/rapid                      | 1.3.0            | unchanged; `-rapid.seed` shards for the slow bridge property                         |
| Playwright (Chromium for the CSP smoke) | 1.65.2           | the pre-installed browser, as in P13                                                 |
| New npm dependencies                    | none             | `@degen/security-load` uses workspace packages and Node 22's global `WebSocket`      |

### Decisions

- **Go for the code, no-go for the launch until the launch checklist is done** — no critical or high
  finding is open (one high, three mediums fixed; one medium accepted with a runbook), but M2 needs servers, the
  freeze, a final genesis, linked Netlify sites and the user journey on the real faucet and on phones, none of which
  exist yet. Full reasoning: the M2 review report (kept private, SECURITY.md).
- **Block gas limit 100 M, blocks 4 MiB, evidence age = unbonding (24 h)** — CometBFT's defaults (no gas limit, 21 MB
  blocks, 48 h evidence) let one proposer stall the network and let evidence outlive the stake. 100 M is 40× the
  heaviest measured message (admin mint to 100 wallets, 2.52 M) and about 5× a 0.8 s block at 200 tx/s. Set by
  `degend init` through `app.ApplyConsensusParams`, so every network genesis gets it.
- **Moderation behind its own allowlist (`INTERNAL_ADMIN_ALLOWED_IPS`)** — quests on Netlify forces
  `INTERNAL_ALLOWED_IPS=0.0.0.0/0`; the read-only checks may stay that open, the hide route may not. Empty means
  loopback only, so a forgotten variable fails closed.
- **One CSP generator in `@degen/config/headers`, applied at build time** — the policy is derived from `chain.json`
  and `bridge.json` for the build's network, so a rebrand or a new endpoint changes it in one place; Vite apps emit
  `_headers` from `securityHeaders(app)`, the hub from its prerender, docs from a post-build step. Inline scripts are
  allowed by sha256 only; inline handlers fail the build. `style-src 'unsafe-inline'` stays: React style attributes
  and the chart need it, and styles cannot run code. `img-src https:` stays: token logos and NFT media are user
  content from any https host (the indexer re-hosts what it can).
- **Screener: per-route framing rules plus an in-app frame guard** — Netlify combines every matching header rule, so a
  `/*` rule with `frame-ancestors 'none'` would also hit `/embed/*`. App routes are listed one by one, and the app
  refuses to render in any frame, which covers routes the list misses.
- **Solana deposit discovery by slot** — the receipt's slot bounds the history scan, so spam that references the PDA
  costs one more page instead of stalling the direction.
- **No circuit breaker added now (finding 005, medium, accepted for M2)** — wiring `x/circuit` needs a store upgrade
  and a contract change; at M2 the team holds more than 2/3 of the voting power, so a halt height stops an exploit in
  minutes (`infra/runbooks/module-vulnerability.md`). It must land before external validators hold more than 1/3.
- **Property runs at 10,000 checks with seed shards** — `TestSupplyInvariantProperty` drives a full keeper per check
  and takes over an hour single-threaded; four processes with seeds 2^40 apart cover 10,000 distinct checks
  (rapid derives check k's seed as seed + k(k−1)/2).
- **Load harness as a workspace package (`security/load`)** — it signs with the SDK like the apps (`TxManager`, local
  sequences, gas cache), refuses the public testnet, and keeps load wallets in memory only. Load memo:
  `degen:app=trade;v=1 … load=p19`, so analytics can drop it.
- **`@degen/types` 0.15.0 for docs-only contract changes** — the P19 rows in 02 §13 (§12.1, §12.5) change no TS type, but
  the changelog rule bumps the minor version with every §13 entry, as P04 did.
- **Pulse perf rate configurable (`PERF_TPS`)** — P13 measured 20 trades/s; P19 §3 asks for 50.
- **The WS hub fans out shared buffers (`messageBuffer`, `send(buf, { binary: false })`)** — the load showed the fan-out
  starving REST in the same process (finding 018); skipping the Redis decode and the per-client encode is less CPU per
  frame without touching the 02 §4 contract (REST median 3.2 s → 1.5 s at 500 live clients in one run each; no
  difference on the hub-only harness). The fix, WS on its own replicas, is P04/P06 work.
- **Load verdict for M2: the chain, REST, the WS hub and the UI meet P19 §3 one by one on a 4-core localnet; REST and a
  heavy WS fan-out in one process do not (finding 018)** — 200 tx/s held for 30 minutes with no failure and a stable
  mempool, so no chain tuning is needed for M2; the combined API target moves to the real host on the launch checklist
  with WS replicas as the fallback. Numbers: the M2 review report §5 (private).
- **RPC node disks are sized for spikes, validators stay without a tx index** — at a sustained 200 tx/s a node with the
  kv tx index grew 4.7 GB per hour, mostly the index; P04 already runs validators with `indexer = "null"` and 1,000
  recent heights, so only RPC nodes carry the index and need the disk alerts and headroom.
- **The API load spreads requests over forwarded addresses (`--spread-ips`)** — with `TRUST_PROXY=1` the API reads the
  client address from `X-Forwarded-For` like behind nginx, so one generator host can load it without raising the
  per-IP limits that production keeps. REST and WS run in separate generator processes so the generator's own event
  loop does not inflate the latencies (its delay is in every result file).

## waitlist · Pre-launch site (Cloudflare) — 2026-12-16

Not a P-block: the owner asked for a site to host on Cloudflare before launch, with the name, a waitlist with X
tasks and animated pages about the chain. Tracked as block `waitlist` in 04-roadmap §3.

### Versions (checked 2026-12-16: `npm view`)

| What                                          | Version                        | Notes                                                                                     |
| --------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------- |
| `wrangler`                                    | 4.173.1                        | 4.174.0 came out on 2026-12-16 and is held back by pnpm's minimum release age             |
| `miniflare` / `workerd`                       | 5.20261208.1 / 1.20261208.1    | pulled by wrangler; `workerd` added to `allowBuilds` (its postinstall fetches the binary) |
| Workers `compatibility_date`                  | 2026-12-01                     |                                                                                           |
| Vite / React / Tailwind / `@tailwindcss/vite` | 8.4.1 / 19.3.1 / 4.3.5 / 4.3.5 | in step with the other apps                                                               |
| `tsx` / `vitest` / TypeScript                 | 4.23.15 / 5.1.2 / 5.9.3        | in step with the monorepo                                                                 |
| Lighthouse / chrome-launcher                  | 13.7.0 / 1.2.3                 | same as the hub                                                                           |

### Decisions

- **Cloudflare Workers with Static Assets + D1, not Pages + Netlify Functions + Supabase** — the owner asked for
  Cloudflare; Cloudflare recommends Workers Static Assets for new projects, and one Worker serves the prerendered
  pages and `/api/*` (`run_worker_first: ["/api/*"]`) from one origin, so the session cookie is first-party and
  there is no CORS. D1 keeps the line next to the Worker with atomic batches and triggers; no external database.
- **App `waitlist`, port 3013, `waitlist.{DOMAIN}`; `SITE_URL` (Worker) and `WAITLIST_SITE_URL` (build) move it to
  another origin** — the apex belongs to the hub after launch, but before launch the waitlist can take it without a
  rebuild of anything else. The name on the site is `brand.name`; renaming is `chain.json` + `pnpm codegen`.
- **Bugle insignia, not in the app switcher or the X header** — every app has a patch (03 §4); the waitlist is
  pre-launch only, so `SWITCHER_APPS` and `x-header.png` stay as they were.
- **X tasks: intent + server timer for follow, like, repost and Telegram; a submitted post link for "post your
  invite"** — the X API is pay-per-use in 2026 and follow/like/repost lookups are the expensive part, so they are
  not verified (the same pattern as P17 quests). The post link must be from the caller's handle and counts once;
  `X_VERIFY_POSTS=1` adds one paid read that checks the author id and the invite code. Each sign-in makes one paid
  `users/me` read.
- **X OAuth 2.0 with PKCE; the token is used once, revoked and never stored** — the site only needs the public
  profile at sign-in (handle, name, account age, followers). Sessions are HMAC-signed HttpOnly cookies
  (30 days); the OAuth state, verifier and ref live in a 10-minute cookie scoped to `/api/auth/x`.
- **Points are a ledger with idempotency keys; recruits are keyed by the recruit's X user id** — retries and
  parallel claims never double-credit, and deleting and re-joining cannot pay a referrer twice. A trigger keeps
  `entrants.points` and a points histogram in step, so a spot is one indexed count instead of a scan.
- **Recruit rules: X account ≥ 30 days, ≥ 10 followers, 2 finished tasks, at most 25 paid recruits** — cheap
  sybil friction with data we already read at sign-in. Values are in `worker/tasks.ts` (TUNE).
- **Turnstile is all or nothing** — a site key without its secret would show a captcha nobody checks; a secret
  without the key would refuse every sign-in. Half-configured, sign-up stays closed and `/api/health` names the
  missing value.
- **CSRF: Origin must equal the site origin and writes must be JSON** — no tokens to manage; browsers send Origin on
  every cross-site POST, and a JSON content type forces a preflight that the Worker never answers.
- **IP addresses only as salted, truncated hashes inside rate-limit counters, purged daily** — enough to slow
  bots, nothing to leak.
- **Ecosystem hosts are text, not links** — before launch `swap.{DOMAIN}` and the rest do not answer; a link would
  be a dead button. Each product shows the milestone it ships in (04-roadmap §2).
- **The TA grinder on `/chain/` runs the real `grindSalt` from `@degen/sdk/ta` in the browser** — a live demo that
  cannot drift from what the launchpad does; it never signs or sends anything.
- **The topographic backdrop renders on the client after hydration** — prerendered, its SVG added about 190 kB to
  each page's HTML (66 kB gzip); now the HTML is 4–7 kB gzip and home LCP is the stamped name.
- **Reveal-on-scroll hides nothing before hydration and nothing under reduced motion** — the prerendered HTML is
  fully visible; after hydration elements already in view are marked first, then the rest fade in as they scroll
  in. CSS only, so the CSP needs no inline scripts.
- **CSP from `_headers`: `script-src 'self' https://challenges.cloudflare.com`, `frame-src` the same,
  `style-src 'unsafe-inline'`** — Turnstile is the only third party; inline styles carry only CSS custom
  properties for staggers.
- **Dev server runs the real Worker router** — a Vite plugin (`tools/api-dev.ts`) serves `/api/*` through the same
  `handleApi` on a local D1 from `getPlatformProxy`, sharing `.wrangler/state` with `wrangler dev` and
  `wrangler d1 migrations apply --local` (migrations tracked in wrangler's own `d1_migrations` table).
- **ESLint lets `apps/waitlist/worker/**` and `tools/**` call `fetch`** — they are server code, like
  `apps/**/netlify/functions/**`; the pages still go through `@degen/sdk/waitlist`.
- **`@degen/types` 0.16.0** — the new 02 §3.3 Waitlist API; 0.15.0 went to P19 (merged first).
- **The waitlist keeps its own `_headers`, built from `@degen/config/headers` parts** — P19 generates one
  policy per Netlify app with `connect-src` over every network endpoint; the waitlist is a Worker that only
  calls itself, so it reuses `BASE_HEADERS`, `TURNSTILE_ORIGIN` and `serializeCsp` with `connect-src 'self'`,
  and its prerender fails on anything that policy would block (`inlineScriptHashes`, `blockedInlineCode`).
- **Copy to confirm before launch** — "access opens in waves, from the top of the line down" and "one email when
  your wave opens" are promises the site makes; they match the intent of a waitlist but were not decided anywhere
  else (UNVERIFIED with the owner).
- **CI `ci` job timeout 30 → 45 min** — the job took 24.5 min on main before the waitlist app; with the new app in
  typecheck, tests and build it was cancelled at 30 min inside "Build all apps" after every earlier step passed.

## rebrand · MAW Chain and the MAW theme — 2026-12-20

### Versions (checked 2026-12-20: `npm view`)

- `@fontsource/geist-sans` 5.3.1 and `@fontsource/geist-mono` 5.3.1 (dev dependencies of `@degen/ui`, copied into
  `packages/ui/fonts/` by `pnpm --filter @degen/ui fonts:sync`; OFL 1.1, listed in `fonts/LICENSES.txt`). No other
  dependency changed.

### Decisions

- **Public name `MAW Chain`, short `MAW`, set through `pnpm rename`** — the owner picked the name after the search in
  the project thread (no chain or token project uses "MAW Chain"; `mawchain.com` was unregistered on 2026-12-20).
  `chain.json` is still the only source; codegen, the brand kit and the ADR-036 vectors were regenerated.
- **Prefix `degen1…`, coin `DEGEN`, chain IDs and domains stay as they are for now** — the owner chose "name and
  design only" on 2026-12-20. Changing them touches vectors, genesis and every address fixture and must land before
  the freeze (04 §4), so it is a separate backlog item (04 §5).
- **MAW is a theme, not a replacement** — `:root[data-theme='maw']` re-maps the shared token names (mud = glass
  surfaces, bone = ink text, chem = the ink accent), so every `@degen/ui` component re-colours with no new props, and
  the other apps keep «Trench Ops» until each is moved and re-checked (04 §5). A test keeps the theme scoped.
- **The second token file `theme-maw.css` may carry raw colours** — the ESLint raw-colour rule ignores it like
  `tokens.css`; `tokens.ts` mirrors it as `MAW_COLORS` and `test/theme-maw.test.ts` checks the mirror and WCAG AA for
  every text colour on the page and on every glass fill. The semantic trio was darkened (`#013F22`, `#7A0B1F`,
  `#4F3000`) because the Trench Ops values fail AA on cyan.
- **Card shape rules sit at class-level specificity (`:where(:root[data-theme='maw']) .dg-card`)** — an app's own
  card padding (`.wl-grinder`, `.wl-honest`…) must still win; at root specificity the theme zeroed it.
- **The mark is two overlapping triangles (`MAW_MARK_PATH`), the ripple is masked stroke bands** — each ring paints the
  mark's outline stroked at 2d + w and erases 2d − w, so rings follow the mark with rounded corners like the brand
  avatar; one string builder serves React (`MawRipple`), the brand kit and satori.
- **Fluted glass is CSS gradients, not an image or canvas** — a repeating 28 px rib (lit edge, shaded edge) over a
  slowly drifting white light: a few hundred bytes in the prerendered HTML, no script, paused under reduced motion. It
  replaces the client-side topographic backdrop on the site.
- **The page background scrolls (no `background-attachment: fixed`)** — mobile in-app browsers drop or repaint fixed
  backgrounds on every scroll; the light is two radial gradients pinned to the top of the document instead.
- **Geist for MAW type** — a neutral grotesk with a matching mono reads as "expensive and technical" next to the glass;
  the stencil faces stay for Trench Ops apps. Weights 400/500/600 only (woff for satori, woff2 for the web).
- **The anchor `#enlist` stays, the waitlist moves to `/waitlist/`** — the owner asked for the waitlist on its own page
  and a home page that sells the chain. The X callback now redirects to `/waitlist/?x=…#enlist` and `refLink` is
  `{site}/waitlist/?ref={code}` (02 §3.3); no redirect from `/?ref=` is kept because sign-ups were still paused when
  the change shipped, so no invite link existed yet. Task ids, rewards and rules are unchanged; the `invite` task
  title and two task descriptions were softened in `worker/tasks.ts`.
- **The address prefix is `maw` (`maw1…`)** — the owner's call after first keeping `degen1…`. Applied with
  `pnpm rename --prefix maw` (chain.json → TS and Go params, chain info, localnet and Ansible vars); every vector
  regenerated by its own generator (`make -C chain vectors`, `vectors:adr036`, `TestAminoGolden -update-amino`);
  address literals in tests, fixtures and docs re-encoded from the same 20 or 32 bytes with a one-off script, the
  recorded indexer blocks included (event strings and the protobuf tx bytes), then the indexer snapshots
  re-recorded. Denom, chain IDs, code name and the names TLD stay `degen` until the owner decides (04 §5). Old
  `degen1…` text stays only in history: DECISIONS and changelogs.
- **"Plan" became "Roadmap" at `/roadmap/`** — the owner's word. The page keeps the phase rail and adds the apps that
  go live in each phase; the waitlist rules, points table and FAQ moved to `/waitlist/`, where they are used.
- **The home hero is a ring canvas, one ring a second** — a ring leaving the mark every second makes the one-second
  block time something you see, not read; pointer movement and taps add rings. Canvas 2D at most 2× DPR, at most 48
  rings, paused off screen and in background tabs, a still drawing under reduced motion. The ring colours come
  from the theme tokens through CSS custom properties, so the canvas holds no raw colour.
- **Trench Ops bracket marks are hidden under MAW (`[ ERROR ]`, `[ NO DATA ]`)** — the state's own title line carries
  the meaning; the TESTNET strip keeps its `[ TESTNET ]` tag because the honesty test and every other app expect it.

## emoji address · Emoji addresses — 2026-12-20

### Versions

- No dependency changed. The alphabet was checked against Unicode emoji data (`unicode-emoji-json` 0.9.0, Emoji 17.0 data) in a scratch folder, not added to the repo; the SDK test re-checks every entry with the
  `\p{Emoji_Presentation}` and `\p{Emoji_Modifier_Base}` properties of the JS engine.

### Decisions

- **An emoji address is a second spelling of `maw1…`, not a new address type** — the owner asked for addresses that
  look like emoji but stay normal addresses underneath. Bech32 allows only `a–z0–9` and Cosmos SDK, IBC, CosmJS,
  Ledger and every wallet depend on it, so the chain, txs, the API, links and QR codes keep `maw1…`; apps convert
  at the edges (02 §8.1).
- **Full reversible encoding, not a registry of short tags** — 20 bytes → 20 emoji of a 256-emoji alphabet needs no
  server, no lookup and cannot be squatted; a short tag would need an on-chain registry like names and could collide.
  22 emoji is long, so `<EmojiAddress display="short">` shows 4…4 where space is tight.
- **2 checksum emoji over the HRP and the bytes** — catches a typo with probability 1 − 1/65,536 and makes an emoji
  address of another network (another HRP) fail instead of decoding to a wrong account. Every app also shows the
  resolved `maw1…` before signing, as it does for names.
- **The alphabet: 256 single code points, default emoji presentation, Emoji 11.0 or older, picked by hand** — no VS16,
  ZWJ sequences, skin tones or flags (the sanitizer strips ZWJ and VS16 would break copy-paste); no faces, hands,
  colour variants (hearts, circles, squares), clocks, moon phases, religious or national symbols, weapons or drugs;
  near-twins dropped (one dog, one cat, one fish, one globe, one ice cream, cars of one shape but two colours…).
  Emoji 11.0 renders on iOS 12+, Android 9+ and Windows 10 1809+. Version 1 is frozen; a change is a new version with
  a new checksum tag.
- **Accounts only** — TAs and collections are contract addresses users should not paste into a send field, and
  valopers are rare; leaving them out keeps "emoji = a wallet" true.
- **Lenient parsing, strict symbols** — whitespace, line breaks, VS15/VS16, zero-width characters and bidi marks are
  dropped (keyboards and chat apps add them), every other code point must be in the alphabet. Any
  `Extended_Pictographic` character routes the input to the emoji parser, so a typo reports "has a typo" instead of
  "not a valid name".
- **The one exception to "no emoji in the UI" (03 §6, §10)** — only `<EmojiAddress>` renders emoji, from data, never
  from JSX literals, so the `degen/no-emoji-in-jsx` lint rule stays on everywhere. Glyphs come from the system emoji
  font (`--font-emoji`); its story is tagged `!visual` because glyphs differ by platform.
- **Shown on wallet Receive and the Scan address page; accepted in wallet send, names transfer, faucet, Scan search,
  bridge deposits and the tracker** — the places where people copy or paste a wallet address. The tracker now uses
  `parseRecipient` too, so it also accepts upper-case `maw1…`.
- **`looksLikeName` checks the account prefix (`BECH32.accAddr`), not the code name** — it compared with
  `degen1` from `CHAIN.codename`, a leftover from when prefix and code name were the same.

## wallet MAW · Wallet in the MAW look, emoji addresses everywhere — 2026-12-20

### Versions

- No dependency changed. Built on the MAW-by-default `@degen/ui` on `dev` (`ui: make MAW the default design
system`); the wallet pages no longer set `data-theme`.

### Decisions

- **The balance card is the wallet's one fluted-glass surface** — the brand banner (cyan into white light through
  vertical ribs) drawn with CSS gradients from the MAW tokens; every other surface is plain frosted glass, so the
  balance stays the brightest thing on Home (03 §11.3, "glass on glass at most two layers").
- **Both spellings sit side by side wherever the user's own address appears** — the short pair (`maw1qz…k3d` and
  the first and last four emoji, each with a copy button) on the balance card, in the account list and in request
  windows; the full pair (the `maw1…` line and an 11 × 2 emoji grid, each with a labelled copy pill) on Receive and
  "Meet your address". The emoji spelling never replaces `maw1…`: QR codes, payment links and everything signed keep
  `maw1…` (02 §8.1).
- **`<EmojiAddress display="grid">`** — 22 equal tiles in two rows of 11, sized by a container query, so the full
  address fits the 360 px popup without wrapping mid-row and is easy to compare with a sender reading it out. Copy
  always yields the 22 emoji with no spaces or variation selectors, whatever the display.
- **Every account address in a tx review carries its short emoji** — a payee who shared an emoji address can be
  checked at the last step; the same short form marks the signing account in request windows.
- **Send names what the input resolved to** — name, emoji address, one of the user's own accounts or a wallet
  address, then the full `maw1…` and its short emoji; sending to the selected account itself is flagged. SDK address
  errors are rewritten in plain words (typo, other network, missing emoji).
- **The new secret phrase is blurred until the user reveals it** — "I wrote it down" and "Copy phrase" stay closed
  until then, and the grid is hidden from screen readers while covered, so the phrase is never on screen by
  accident (shoulder surfing, screen sharing).
- **The toolbar popup body is a fixed 360 × 600** (`html[data-surface="popup"]`, set in `mount.tsx`) — Chrome sizes
  a popup to its document, and onboarding and unlock have no fixed-size layout, so they opened as wide as their
  longest line. The full tab (`?view=tab`) and the request window stay fluid.
- **Toolbar and web icons are the MAW mark on a rounded cyan tile** with the white ripple from 128 px up (the brand
  avatar); 16 and 32 px drop the rings and enlarge the mark to stay legible.

## Fresh repository — 2026-12-20

- **The code moves to a new repository, `slipperyjar/mawchain`, as one initial commit, and the repository is public**
  — the owner asked for a clean start with no history and an open repository (public repositories also get free CI
  minutes). The earlier repository, its PRs and merge commits are not carried over, so the
  roadmap (04 §3) lists every finished block as "initial commit".
- **No assistant-specific files** — editor preview configs and the assistant instructions file were removed; the
  project rules live in `CONTRIBUTING.md`, and codegen no longer writes per-app preview configs. The
  dev-port contract (00 §6) is unchanged.
- **The Go module path stays `github.com/slipperyjar/degen-chain/chain`** — it is an identifier, not a URL anyone
  fetches: the chain module is built from this monorepo, never `go get`-ed. Changing it would regenerate every
  `.pb.go` (the path is embedded in the raw proto descriptors) for no user-visible gain; it changes together with
  the `degen` code name if that is ever renamed (04 §4).
- **Container images keep `ghcr.io/<owner>/…`** — `release.yml` derives the path from the repository owner, which
  did not change.

## waitlist · Pre-launch site without testnet mentions — 2026-12-20

- **The pre-launch site has no TESTNET strip and names the testnet only in the roadmap** — the owner's request: the
  site is a landing about the chain and the testnet is not announced yet. This overrides the "strip on every page"
  rule (03 §8.1) for `apps/waitlist` only; every app keeps the strip and the full footer. A page test fails if
  "testnet" shows up on any page, title or description outside /roadmap/ and the home roadmap teaser.
- **Honesty without the testnet frame** — the footer says "Not financial advice."; "Waitlist points have no promised
  value." stays in the footer and the hero; "Nothing is for sale" (hero) and "There is nothing to buy" (FAQ, chain
  page) replace "Test DEGEN has no value", which only makes sense once the testnet is public. The bridge is still
  described as federated, devnet assets only, never mainnet funds.
- **No chain id on /chain/** — `degen-testnet-1` names the testnet; the spec sheet and the stack section drop it.
- **Products ship in "phase 01 / 02", the roadmap keeps "Public testnet α / Testnet β"** — `PHASE_SHORT` for the
  ecosystem page, `PHASE_LABEL` for the roadmap, so the two stay linked by the phase code.
- **`Footer` takes a `note`** — defaults to the 03 §8.5 line (`FOOTER_NOTE`), so the apps are unchanged.
- **The X follow task and the invite post drop "testnet"** — "In line for MAW Chain." and "Launch news and the first
  access waves land here." Points and verification are unchanged.

## waitlist queue · A plain line and a share card — 2026-12-20

No new dependencies: the card uses the canvas, `ClipboardItem` and the Web Share API that browsers already ship.

- **The waitlist is a line by sign-up order, nothing else** — the owner's request: no tasks, points, invites,
  referrals or leaderboard. Spot = the number of entrants in good standing with a smaller id, plus one, so the
  order is the sign-up order and a held, banned or deleted account moves everyone behind it up. This supersedes
  the points, tasks and post-check lines of the waitlist block and of "Pre-launch site without testnet mentions"
  above (the follow-task text and "Points and verification are unchanged").
- **The migration keeps people's places** — `0002_queue.sql` rebuilds `entrants` without `points`, `ref_code` and
  `referrer_id` and copies every row with its id, then drops `ledger`, `task_progress`, `referrals`, `used_posts`,
  `points_hist` and their triggers. Order was by points before; from now on it is by id, which is when each person
  joined. A test runs 0001 → 0002 on a filled database.
- **The card is drawn in the browser, not on the Worker** — a 1200 × 675 canvas with the fluted glass, ripple rings
  around the X picture, the spot and the site address. Server-side rendering would need a wasm renderer and fonts
  in the Worker (bundle size and CPU limits on the free plan) and an image route per person; the browser already
  has the fonts and the data. The page shows it as a data: URL because the CSP allows `img-src 'self' data:` and
  not `blob:`.
- **The X picture goes through `GET /api/me/avatar`** — a canvas with a cross-origin picture is tainted and cannot be
  exported, and `pbs.twimg.com` is not in the CSP. The Worker stores only the picture's URL from `users/me`
  (`_normal` → `_400x400`), accepts only `https://pbs.twimg.com/profile_images/<digits>/<file>`, fetches it with
  redirects off, allows JPEG/PNG/WebP/GIF up to 1 MB, and serves it only to the session owner with
  `private, max-age=86400`, `nosniff`, `default-src 'none'` and same-origin CORP.
- **Copy, Save and Share next to Post on X** — an X intent link cannot attach a picture, so the panel copies the PNG
  (`ClipboardItem`), downloads it, or hands it to the system share sheet where `navigator.canShare({ files })` says
  yes; the intent carries the text and the waitlist link.
- **The launch-day email stays optional** — it is the only way to tell people when their wave opens; it is still
  one message, never shared.
- **The roadmap has 12 phases in 4 stages, and people run nodes before the public testnet** — the owner asked for a
  longer road with the real steps: Build (spec, core, waitlist), Network (private devnet, node runners, validator
  testnet), Testnet (α, β, stress and chaos), Mainnet (audits, genesis, mainnet). Node runners and the validator
  testnet are a new milestone M1b in 04 §2; α, β and stress map to M2, M3 and M4; audits, genesis and mainnet are
  the "Mainnet" backlog track. Phase codes moved, so `PHASE_SHORT` is "Phase 06 / 07".
- **The Quests product line says "Missions", not points** — the site must not mention points anywhere; the Quests
  app (P17) keeps its campaign points, which belong to the testnet, not to the waitlist.
- **The roadmap stages use `wl-era*` classes** — `wl-stage*` already belongs to the coin lifecycle on /chain/;
  sharing the name changed that section's title size and border.

## waitlist · New Cloudflare account — 2026-12-20

- **The site moves to a new Cloudflare account with the subdomain `mawchain`** — the owner's choice. `wrangler.jsonc`
  carries the new D1 id and `SITE_URL=https://degen-waitlist.mawchain.workers.dev`; the new database starts empty and
  gets both migrations. The D1 id is not a secret; `SESSION_SECRET` and the X and Turnstile secrets are set again on
  the new account with `wrangler secret put`. The old deployment is left to the owner to delete on the old account.

## Public repository — 2026-12-20

- **The repository can be opened as is** — the owner wants the new repository public. Nothing in it is a secret: the
  `.env.example` files are empty, the mnemonics and Solana keypairs are labelled TEST ONLY and only fund localnets,
  the D1 id and the workers.dev subdomain are identifiers. CI uses no secrets and runs with read-only permissions;
  releases need a tag, which only maintainers can push.
- **Block briefs and the assistant project instructions are not public** — they were working notes. The rules a
  contributor needs are in `CONTRIBUTING.md`; block status stays in 04 §3.
- **Security findings stay private until fixed** — the threat model, the M2 review report, the 18 findings and the
  launch checklist moved out of the repository (the owner keeps a copy). New findings are private GitHub security
  advisories, published after the fix ships; `SECURITY.md` asks reporters to use GitHub's private vulnerability
  reporting. Backlog items and spec lines describe the work, not the weakness. Fixed findings keep their numbers in
  code comments.
- **No other projects' names in the knowledge base** — the "analog" column of 00 §2 became a neutral "kind"; the
  brand guard tests keep their lists because they exist to keep those names out of the UI.

## swap, bridge · The MAW redesign — 2026-12-20

### Versions

No new dependencies: both apps take the MAW look from `@degen/ui` (MAW is the kit's default since the same day).

### Decisions

- **Every Swap and Bridge page opens with an eyebrow, a display title and one lead line** — the page head of the
  MAW site, so the apps read as the same product. On a 390 px phone the head takes about 120 px and the form still
  starts above the fold.
- **No decorative stencil markings** (`UNIT-02`, `PONTOON`, `LEDGER`, `OFF THE MAP`…) — they belong to «Trench
  Ops»; MAW cards carry a plain title. Ids people need (`#7` on a withdrawal, the pool number) stay as mono text.
- **A deposit always shows the account it lands on in both spellings** — 22 emoji are easy to misread and a
  `maw1…` string is easy to mistype; showing the other spelling under the field (03 §6: the emoji form sits next
  to `maw1…`, never instead of it) makes a typo in either visible before signing. The tracker does the same for
  the deposit recipient and the withdrawal sender.
- **An emoji address typed as a withdrawal destination is named as one** — it used to fail as "Not an EVM
  address", which suggested a formatting problem instead of the wrong network.
- **A wallet address in the token search is answered as a wallet** — `maw1…` and emoji input used to fall into a
  token search that could only say "no match".
- **The typed amount is cut to the decimals of its token** — a flip, a new token or a link could leave more
  fraction digits than the token has, so the field showed a number the form refused ("Enter amount" next to a
  value). Cutting truncates toward zero, so the user never pays more than they typed.
- **Liquidity forms use one shrinkable grid column** — an implicit `auto` track let the inputs push past the
  card edge at 400 px.
- **On phones the pool page shows reserves, then the forms, then the chart and trades** — the forms used to sit
  under about 700 px of chart and trades.
- **"Failed to fetch" reads "Network unreachable"** — the raw browser string told people nothing; the status
  page and the tracker now title their errors instead of the kit's generic one.
- **Status words are mono caps with a dot in the bridge** (Open, Paused, Backed, Short, In flight, Arrived) —
  `--up` and `--down` mark healthy and broken states, `--wait` a pause; a short local component until the kit has
  one.

## ui · MAW becomes the design of every app — 2026-12-20

### Versions

- No dependency was added. Geist and Geist Mono stay at `@fontsource/geist-sans` 5.3.1 and `@fontsource/geist-mono`
  5.3.1 (already pinned on 2026-12-20 for the pre-launch site). Tailwind 4.3.5, lightweight-charts 5.3.0,
  lucide-react 1.88.0 unchanged.

### Decisions

- **MAW replaces «Trench Ops» in the kit itself, not as an opt-in theme** — the owner asked for every app in the new
  design. The glass values moved to `:root` in `tokens.css`; `theme-maw.css` and `components/theme-maw.css` were
  removed and their rules folded into the component files, so an app gets the new look by importing
  `@degen/ui/styles.css` with no attribute. `data-theme="maw"` is still accepted and changes nothing.
- **Token names stay (`mud-*`, `bone-*`, `chem`, `olive`, `khaki`)** — five app threads were restyling in parallel on
  top of the kit; renaming 40 variables and every Tailwind utility would have broken all of them at once. 03 §2.4 maps
  each historic name to its role (surface, text, accent).
- **A second, dark variant: ink (`data-theme="ink"`)** — dense, number-heavy screens (terminal, screener, scan) read
  better on deep ink than on bright cyan for hours at a time; it is the brand's ink colour, not a generic dark mode.
  Apps pick it with `degenUi({ theme: 'ink' })` (set before first paint) or `<AppShell theme="ink">`. `tokens.ts`
  mirrors it as `INK_COLORS`, and `themeColors()` + `useTheme()` let canvas code (the candle chart) follow it.
- **Separate fill colours for candles, bars and sparklines (`--up-fill`, `--down-fill`, `--wait-fill`)** — the text
  trio has to be dark to pass AA on cyan, and dark candles read as noise; fills are not text, so they keep bright
  green, red and amber on both themes.
- **Opaque `--mud-solid` for table rows and pinned columns** — a translucent row under a pinned column showed the
  scrolled cells through it.
- **Tracked-wallet tags are a coloured dot, not tinted text** — the eight pastel tag colours fail AA as text on glass;
  `TAG_COLORS` stays frozen because the terminal stores tag indexes.
- **Labels lose their brackets (`[ LIVE ]` → `LIVE`) through `unbracket()` inside the kit** — apps still pass the old
  strings; the components strip them, so no app had to change at the same time.
- **App icons were redrawn as line glyphs on a 24 px grid (rocket, candles, radar, drop…)** — the stencil patches
  belonged to the old look; labels and `INSIGNIA` keys did not change, so every call site still works.
- **`GlassBackdrop`, `SectionHead` and `AddressInput` moved into the kit** — the site had its own glass backdrop and
  three apps were about to copy it; `AddressInput` takes `parse` as a prop so the kit still does not depend on the SDK,
  and shows the resolved `maw1…` under an emoji address (03 §6).
- **The Tailwind preset carries the MAW utilities (`rounded-card`, `shadow-glass`, `bg-up-fill`, `bg-mud-solid`…)** —
  the old preset only had `rounded-input: 2px`, which would have drawn square fields next to 12 px kit fields.
- **Tab panels and text inputs can shrink below their content (`min-width: 0`, `width: 100%`)** — a wide table in a
  tab panel and the input's default 20-character size widened the page to 437 px on a 390 px phone.
- **Old font files are deleted only after every OG function probes Geist** — scan and screener look up their font
  directory by a file name; `OG_FONT_PROBE` now exports the name so it changes in one place.
- **`data-theme="dark"` is an alias of ink in the kit** — Starlight names its themes `light` and `dark` and its
  own styles test for those names, so the docs keep Starlight's theme switch and get the ink palette for free;
  `useTheme()` reads both names.
- **The docs get both themes back (Auto, Light = glass, Dark = ink), replacing "dark only"** — the old rule existed
  because «Trench Ops» had one dark theme; MAW has two. Content pages sit on a lifted reading sheet (ice on glass,
  a raised ink layer on ink) because long text on saturated cyan tires the eye; code blocks stay ink panels in both
  themes with one dark Expressive Code theme.
- **The ink footer re-maps the text tokens inside itself** — apps put notes in `Footer extra` with
  `text-bone-faint`, which is dark ink on the glass page and was invisible on the ink footer (Quests' points
  note). Inside `.dg-footer`, `--bone*`, `--chem` and `--line` now take ice and cyan-highlight values.
- **Quest badge art is a MAW glass tile** — the cyan field with fluted ribs, a frosted card, a pill ribbon with
  five stripes from the badge id (the middle one ink, with a dot centred on it) and the title in Geist, not
  uppercase. Still a plain SVG from the function: no fonts embedded, no user text besides the escaped title.
- **Holder tags wrap under the address in a narrow column** — the P11 follow-up: the address shrank under the
  CURVE / CREATOR badges and showed through them at 360–380 px; the row now wraps the tags to a second line and
  the address ellipsizes.
- **Chart markers on one candle are merged and capped (`stackMarkers`, three per candle side)** — Lightweight
  Charts reserves room for every stacked marker, so a burst of trades in one candle squashed the candles; own
  trades are kept first, merged markers read "latest amount ×n".
- **The quests X follow quest is live** — `brand.x` is now the real profile (`@mawchain`), so the catalog lists
  `s1-follow-x` with its follow intent; Telegram and the launch repost stay hidden until their values exist.
- **DataTable empty and error states render beside the column-wide box, sticky at the left edge** — they were centred
  across the full column width, so on a phone the phrase was cut off at the frame; the state row is still a
  `row`/`gridcell` inside the grid. The 57 visual baselines were re-recorded in MAW after this change.

## scan, faucet, names, hub · The MAW redesign — 2026-12-20

### Versions

No new dependencies: the four apps take the MAW look from `@degen/ui` (MAW is the kit's default since the same day).

### Decisions

- **Each app opens on the kit's `GlassBackdrop` with the ripple mark beside the title** — the same first view as the
  MAW site, so moving between the site, Scan, Faucet, Names and the Hub feels like one product. On phones the emblem
  is hidden and the search field or the first step sits above the fold.
- **No stencil markings** (`UNIT-12 · NAME REGISTRY`, `TAG`, `REC`, `[ RENEW ]`, `LOT 0042 · FIELD KIT`…) — they
  belong to «Trench Ops»; cards carry a plain title and states are kit badges.
- **The Scan search box resolves an emoji address before the request** — a typo in 22 emoji is easy to make and hard to
  spot; the box shows the `maw1…` it resolves to, or names the problem (wrong length, failed checksum), so a wrong
  paste never turns into an empty result page. The API search accepts the emoji spelling too, so the ⌘K search of
  every app finds it.
- **The names page shows the emoji spelling next to the resolving address, and the transfer dialog next to the
  recipient** — a transfer cannot be undone; two spellings side by side make a wrong recipient visible (03 §6: the
  emoji form sits next to `maw1…`, never instead of it).
- **The hub's boot panel and topographic canvas are removed** — both were «Trench Ops» effects; the glass is CSS from
  the kit and the ripple one SVG, so the home page needs no canvas, no Web Worker and no post-hydration panel. The
  worker also threw `window is not defined` in dev.
- **The hub apps grid gives four flagship apps a double tile (Pump, Terminal, Wallet, Scan)** — with twelve apps on
  four columns this fills every row without gaps; on phones the grid is two columns and flagship tiles span both.
- **App tiles carry an explicit accessible name (`MAW Pump`, `MAW Terminal, beta`) and describe the line and the live
  number** — the computed name ran the badge, the brand and the line together ("BetaMAWTerminalPulse…").
- **The hub OG card uses `renderMawOg`** — the same fluted glass and ripple card as the site, instead of the app-icon
  card of the old look.
- **Names hides the 1–5 year price table on phones** — the term picker already shows the price, and the table pushed
  the claim button below the fold.

## security · Module breaker, bridge queue lanes, RPC guard and session hardening — 2026-12-20

### Versions (checked 2026-12-20: `go list -m -versions`)

| Dependency                     | Version | Note                                                                                                |
| ------------------------------ | ------- | --------------------------------------------------------------------------------------------------- |
| `cosmossdk.io/x/circuit`       | v0.2.0  | latest; the line for Cosmos SDK 0.53                                                                |
| `github.com/gorilla/websocket` | v1.5.3  | latest; already in the module graph through CometBFT, now a direct dependency of `degend rpc-guard` |

### Decisions

- **x/circuit is the module breaker** — it is the SDK's own emergency stop: it refuses a disabled Msg in the ante
  handler and in the message router, nested `authz.MsgExec` included, and needs no change in our modules. A
  per-module guardian pause would have meant a new message, a param and a check in every keeper.
- **The breakable list is computed, not hand-written** — `app.CircuitBreakableMsgURLs` takes every `degen.*` Msg from
  the interface registry, so a new message is breakable on the day it lands; a new message whose signer field is
  `authority` fails the build's test until it is classified as gov-only or user-signed.
- **Gov-only messages and the bridge pause stay out of a breaker's reach** — parameter updates, asset registration
  and `MsgUpdateBridgeParams` are how governance fixes an incident, and the guardian's `MsgPause` is itself an
  emergency control; a breaker key that leaked must not be able to block either. Gov keeps every permission.
- **No breaker account in the default genesis** — who holds the breaker is an operator decision per network;
  `degend genesis set-circuit-breaker` adds one during the ceremony and gov can authorize more later. The runbook
  asks for one per on-call operator.
- **Bridge deposits wait in per-asset lanes, served round-robin** — one asset's full window used to hold back every
  later deposit in the shared queue scan. Lanes keep FIFO within an asset (a new deposit never jumps its own lane)
  and let other assets mint in the same block; the 50-attempt cap per block stays. Consensus version 2 builds the
  lanes from the existing queue, and a new invariant checks they match.
- **Validation walks slices, not map literals** — Go randomizes map order, so the first error a node reported could
  differ between nodes. The static checks now fail on any map-literal range in module code.
- **The public RPC goes through `degend rpc-guard`** — nginx can filter paths but not JSON-RPC bodies or WebSocket
  messages, and CometBFT accepts every method in all three forms. The guard decodes requests exactly as CometBFT does
  (encoding/json, the same field tags, batch first), so duplicate or differently cased keys cannot smuggle a
  method past it. It ships inside `degend` so RPC hosts need no new artifact; a release without the command makes
  the proxy role warn and fall back to the direct proxy instead of failing the deploy.
- **`net_info`, `unconfirmed_txs`, `broadcast_tx_commit` and `broadcast_evidence` are closed to the public** — no app,
  wallet, indexer or state sync path uses them; they expose peers and the mempool or hold connections open.
  Operators still reach every route on 127.0.0.1:26657.
- **The WS hub runs apart from REST (`API_ROLE`)** — one process can serve both (`all`, the default for local work
  and small hosts); production runs `rest` and `ws` replicas behind one host so a burst of live frames never queues
  REST requests. Clients see no change.
- **Uploads are refused above 25 megapixels, every frame counted** — logos, banners and NFT media never need more;
  the size is read from the header first, so an oversized image costs no decode.
- **Localhost origins only on local and devnet** — on the public networks any local process could pass the CSRF
  check from there. A developer running an app locally against testnet adds that origin to `ALLOWED_ORIGINS`.
- **SDK clients treat a non-JSON 2xx answer as `BAD_RESPONSE`** — a misrouted deploy answers API paths with the app
  shell; failing in the client lets every app show its error state instead of reading fields of a string.
- **The quests functions ask the API whether a session was signed out** — they verify the shared cookie themselves
  and have no access to the API's Redis. The signature travels in a POST body to stay out of URLs and logs. Reads
  degrade to signed out when the API cannot answer; writes fail.
- **Waitlist sessions carry the X account and a session epoch** — a row id alone could name another person after
  a row is deleted, and a copied cookie outlived sign-out. Signing out moves the epoch on, ending every copy;
  old-format cookies are refused, which signs everyone out once after the deploy.
- **Turnstile tokens must come from the site's hostname** — Cloudflare reports where a token was solved; checking it
  stops tokens farmed on another page with our site key. Cloudflare's documented test secrets report `example.com`
  for every page, so the check is skipped for them.

## trade, screener · The MAW redesign — 2026-12-20

### Versions

No new dependencies: both apps take the MAW look from `@degen/ui` (MAW is the kit's default since the same day).

### Decisions

- **Terminal and Screener open on the ink theme, with a switch to glass** — both are dense, number-heavy screens
  people read for hours, which is what ink is for (see the `ui` entry); the bright glass look stays one click away
  (Terminal: Settings → General; Screener: the sun and moon button in the top bar). The choice lives in
  `localStorage` and an inline script in `index.html` applies it before first paint, together with the browser
  theme colour, so there is no flash of the other theme.
- **The Screener embed takes `theme=dark|light`** — project sites are light or dark; `dark` keeps the previous
  default, so every snippet already pasted renders as before. An inline script applies it before first paint.
- **A trade engine sells on the chain balance while its cached balance predates our own last fill** — "Sell 50 %"
  right after a buy halved the balance from before the buy; the engine now tracks when each wallet's last trade
  settled and trusts the cache only if it was refreshed after that. Buys are no longer vetoed on such a cache either:
  the chain refuses what the wallet cannot pay.
- **After our own fill the warm router source re-reads that token's curve or pool once** — the next quote was built
  on the snapshot from before the fill and the chain refused the sell; one re-read, then the live channel is
  trusted again. A quote that still fails is retried once on a fresh chain read.
- **Phones get no trading-wallet chip in the top bar** — below 480 px it showed an icon without a balance and cut the
  app name to "Termi…"; the bottom Wallets tab already opens the same dialog.
- **Portfolio totals stay exact below a million DEGEN** — `3K` next to `2,587.76` hid the actual value; above a
  million the compact form returns with the full value in the tooltip.
- **Change columns in the Screener table are 88 px** — `+1,400.3%` is nine characters and the 72 px column cut its
  sign; compacting big moves would hide the decimal people compare.
- **The Screener maker filter takes a pasted `maw1…` or emoji address** — the only way to filter was clicking a
  trade, so a known wallet could not be looked up; the chip then shows both spellings (03 §6).
- **`CandleChart` leaves negative price and mcap ticks blank** — the scale margins under a series near zero (and the
  stacked trade markers) printed `−0.0₅4999` and `−30K` on the axis; prices are never negative.
- **The embed plot takes its measured height** — the old fixed 74 px allowance for the header and footer missed the
  chart's own toolbar and credit line under Geist, so the time axis ran under the caption.
- **App titles, the embed caption and notifications use `BRAND.short`** — "Degen Screener" was hardcoded and
  survived the rebrand.

## pump, nft · The MAW redesign — 2026-12-20

### Versions

No new dependencies: both apps take the MAW look from `@degen/ui` (MAW is the kit's default since the same day).

### Decisions

- **The board and Explore open with a fluted-glass hero, and the most interesting item sits inside the ripple** —
  the coin closest to graduation on Pump, the drop minting now (or the next one) on the Market. It replaces the
  "King of the Trench" plate and gives the first screen one thing to look at, the way the MAW site does.
- **Calm copy and no `[ … ]` markings** — "Launch coin", "Launch collection", "No sales yet." instead of
  "Deploy coin", "Radio silent…", `[ UNIT-02 ]`; the trench vocabulary belonged to «Trench Ops». Items without a
  name read `#12`, not `LOT #0012`, because the number is what people type and share.
- **Pages use one shrinkable grid column (`.pump-page`, `.nft-page`), in the components layer** — a grid's
  implicit `auto` track grew to the min-content of tab rows and amount fields and scrolled 390 px phones sideways;
  the frame is layered so `pb-*`, `gap-*` and `grid-cols-*` on a page still win (unlayered, it cancelled the
  bottom padding that keeps content above the sticky trade and launch bars).
- **Emoji addresses are accepted wherever a person types an account and never leave the app** — the royalty
  recipient, admin-mint recipients and allowlist CSVs take `maw1…` (any case) or the emoji form, and the chain,
  URLs and allowlist roots get the canonical lowercase `maw1…`, so an allowlist pasted in emoji has the same root
  as the same list in `maw1…`. Emoji routes (`/profile/<emoji>`, `/u/<emoji>`) redirect to the `maw1…` URL so
  links stay one shape.
- **A recipient list is split by lines, commas and semicolons first, and by spaces only for `maw1…` chunks** —
  the SDK ignores spaces inside an emoji address, and a copied emoji address with gaps must stay one recipient.
- **A genesis account shows no join date** — the indexer has no first-seen time for genesis accounts and the API
  answers `joinedAt: 0`, which rendered as "joined 57y ago".
- **The mint button opens with the first block inside the phase, not with the timer** — the timer runs on the
  estimated chain clock, but the wallet simulates the mint against the latest block, which can be a block older
  than the start; a click at 00:00:00 failed "mint not live". The button reads "Opening…" until a block in the
  phase exists, and a status older than 15 s never holds it.
- **Position wrappers around images instead of `absolute` on the image** — `NftImage` sets `relative`, and with
  plain class joining `relative` won, so the collection avatar never overlapped its banner.

## waitlist · Direct X sign-in on mawchain.com — 2026-12-21

### Versions

- `jsonc-parser` 3.3.1 (latest on npm, already in the lockfile through other tools), dev dependency of
  `@degen/waitlist`: the build reads `wrangler.jsonc`, which has comments and trailing commas.

### Decisions

- **The site has one public host, `https://mawchain.com`** — the owner is moving the site from workers.dev to the
  domain. The live Worker still called `degen-waitlist.mawchain.workers.dev` its own while it was served on the
  apex, so every sign-in start from the apex was refused ("Origin not allowed") and X would have sent people back
  to workers.dev without their OAuth cookie. `SITE_URL`, the Custom Domain in `routes` and the build origin are
  now the same host, `workers_dev` is off, and `www` is a zone redirect rule rather than a second host of the
  Worker. A test keeps `SITE_URL` and the Custom Domain equal and under `brand.domain`.
- **The build takes its origin from `wrangler.jsonc`** — canonical and OG URLs, `robots.txt` and `sitemap.xml`
  of the live site named workers.dev because the deploy was built with a hand-set `WAITLIST_SITE_URL`. A
  testnet build now reads `SITE_URL` from the Worker config (`scripts/site-url.ts`); `WAITLIST_SITE_URL` still
  overrides it.
- **"Continue with X" goes straight to X: `GET /api/auth/x/start` answers with the consent screen** — the owner
  asked for a direct X login that connects cleanly. The tap is a plain top-level navigation; the Worker sets the
  state cookie and redirects to X in the same response, with no JSON round trip and no script between the tap
  and X. `POST /api/auth/x/start` stays for the Turnstile path, where a token has to travel first.
- **The direct start runs only for a navigation from the site itself** — Fetch Metadata must say `same-origin`
  or `none` (typed or bookmarked), mode `navigate`, destination `document`; browsers that send none of these
  pass. A link from another site, an image or frame, or the same Worker on another host lands on the waitlist
  panel without touching the OAuth cookie, so a third-party page cannot start or reset someone's sign-in.
- **`limited` is a sign-in result** — a rate-limited direct start or callback used to come back as "failed",
  which tells people X is down; now the panel says "Too many tries" (`WaitlistXResult`, `@degen/types` 0.21.0).
- **The panel drops its spinner when the page comes back from the back-forward cache** — after Back from X's
  consent screen the button kept spinning.
- **The X Client ID lives in `wrangler.jsonc`** — `wrangler deploy` replaces dashboard variables (no
  `keep_vars`), so an id typed in the dashboard would vanish on the next deploy; the secret stays a Worker
  secret.

## waitlist · The panel after the first live sign-in — 2026-12-21

- **The X picture is fetched with `redirect: 'manual'`** — the first live sign-in showed the first letter instead of
  the picture: workerd refuses `redirect: 'error'` unless the `fetch_redirect_error` compatibility flag is on, so
  every `GET /api/me/avatar` threw and answered `NO_AVATAR`. `'manual'` hands back a 3xx, which is not `ok`, so
  redirects are still never followed. The test upstream now refuses `'error'` the way workerd does; the old code
  fails the picture test.
- **Signed out, the panel is one line and Continue with X** — the owner's request: no preview card, no "post your
  card" and no fine print about what is read (the privacy page keeps it).
- **Signed in, one row says who you are and where you stand** — the X picture (or the first letter), the name and
  `@handle` on the left, the spot and "of N in line" on the right, in the site's sans and display type; the
  uppercase mono labels and the mono number read as a different component. The picture is fetched once and
  shared by the row (as a data: URL) and the card.

## waitlist · The ink look and the Glass / Ink switch — 2026-12-21

- **A second look for the site, switched live from the top bar** — the owner asked for a version of the site in
  the style of the ink promo reel (black, cyan halftone, the white mark) and a switch to compare it live. Both
  looks are on every page; Glass stays the default until the owner picks. No new dependencies.
- **The look lives on `<html>` and is set before the first paint by `public/look.js`** — the pages are
  prerendered and the CSP allows no inline scripts, so a tiny same-origin classic script at the top of
  `<head>` reads `?look=` or the saved choice and sets `data-look` and `data-theme`. The alternatives were a
  CSP hash (one more thing to keep in sync with every page) or a Worker rewrite of the HTML (the asset server
  serves pages without the Worker). Glass costs nothing extra; ink costs one small cached request.
- **`?look=ink` in a link opens and remembers the look** — so the ink version can be sent to someone without
  telling them where the switch is.
- **Both backdrops are in the markup and CSS picks one** — the switch is instant, the prerendered page is right
  before React runs, and the halftone canvas only gets a WebGL context once it is shown.
- **The halftone is live WebGL, not images** — the reel's look is a dot screen over moving pictures; baked images
  would be megabytes per page and still. Two passes keep phones cool: the noise at a quarter of the CSS size,
  the dot screen at up to 2× within 2.6 megapixels, 30 fps at most, only while on screen. A CSS dot screen
  stands in without WebGL, a still frame under reduced motion.
- **Dots shrink behind text instead of a dark scrim** — text reads, and the picture stays a halftone (a scrim
  greys the dots). The box is measured from the visible words with a Range, so a full-width heading block
  does not black out the whole hero.
- **`--maw-black` (`#03080B`) is a brand constant** — the reel prints on near-black, not the deep teal ink of
  the app variant; the site maps `--mud-950` to it under the ink look and keeps every other ink token.
- **Accents that are ink on glass use `--chem`** — on glass `--chem` is the same ink, so nothing changes there;
  on ink they turn cyan instead of disappearing on black.
- **The share card follows the look** — in ink the picture sits in the throat of a still whirlpool, printed by
  the same renderer; without WebGL the card is plain black with the same type.
- **One dim page print under the sections, not plain black and not more heroes** — the owner found the plain
  black under the heroes flat and asked for one whole page that does not tire the eyes. A single fixed canvas
  per page prints a large, dim smoke (deep-cyan dots at 45% opacity, calmer behind the reading column) and
  heroes and bands fade into it. It is still while the reader reads: the picture follows the scroll position
  and is drawn only on scroll, resize and a look switch, so it costs nothing on a still page.
- **The chain page leads with markets, not speed** — the owner wants the emphasis off speed. The title is
  "Markets, built in" and the lead names the native markets first; one-second finality stays a fact in the
  lead and in the consensus section.
- **Ink prints on paper: the reel inverted** — the owner found the black site heavy and asked for the same
  look in light colours, as an inversion. The page is ice paper, cards are white paper, the dots stay cyan and
  merge into ink where the reel had ice, type and the mark are ink. The ink look now keeps the light
  `@degen/ui` theme (`data-theme="maw"`) and only swaps the page and card fills, so no component needs a third
  palette; the black-field version, its ink theme and its cyan accents are dropped. `--maw-black` stays as
  the reel's field. The faint page print and the heroes' fades carry over unchanged.
- **The big figures (`≈ 1 s`, `maw1`) are plain type in both looks** — the owner found the dot-screened
  figures ugly.
- **A brighter page print was tried and dropped** — a full-strength print under every section, with the dots
  shrinking around each block of words, made the page loud; the owner asked to go back.
- **The ink paper is pale sky (`--maw-sky`, `#C4ECFA`), not ice** — on ice the white cards melted into the
  page; the owner asked for a bluer page or brighter dots. The sky paper keeps ink type far above AA and lets
  white cards (now near-opaque) stand off it; the faint page print goes from 45% to 70%. A brand constant, not
  a `color-mix()`, because the halftone reads its paper colour through a 2D canvas, which older in-app
  browsers may not parse for `color-mix()`.

## waitlist · Copy that says what the chain is for — 2026-12-21

- **The tagline names the job, not the speed** — "A layer-1 for launching and trading coins. Trades settle in about
  a second. Same rules for every coin." replaces "A layer-1 built for fast markets…". A review of 28 chain sites
  (owner research, 2026-12-21) showed the clear ones lead with what the chain is for and back it with one or two
  proofs; "fast markets" did not tell a visitor what they would do here.
- **A "Rules, not promises" block on the home page** — the four rules every launched coin follows, each checked
  against 01-chain-spec §8 and 02 §1.6: no mint key and no admin, a dev buy capped at 10% of the curve, the LP
  burned at graduation, boosts that never touch trending. They are the reasons to trust a coin here, and before
  this they were only on /chain/ and in product facts. The block reuses the shared-kit grid; no new styles.
- **Plain words over internals** — "salt", "grinds", "constant-product", "hops", "escrowed", "federated
  lock-and-mint with threshold attesters" and "one config file names the network" are rewritten in plain words
  with the benefit first (for example "burns the LP, so nobody can pull it"). Facts and numbers are unchanged.
- **"One wallet" instead of "one address" and "one SDK"** — for a trader the point is that every app signs in
  with the same wallet; the SDK stays as the builders' line on /ecosystem/.
- **Two FAQ entries** — "What makes it different?" and "When does it open?", the two questions a visitor asks
  after "What is it?". The answer to the second names nodes and validators, not the testnet (03 §11.4).

## waitlist · The glass look printed in halftone — 2026-12-21

- **Glass heroes, bands and the share card are halftone fluted glass** — the owner asked for the glass look in
  the style of a reference banner: solid cyan on the left fading into white halftone dots on the right, with
  vertical rib bands. The halftone renderer of the ink look gains a `flutes` picture (ribs four dots wide, each
  mirroring the light behind it, lit on one edge) and a square screen, so both looks share one canvas, one
  shader pair and one WebGL context per hero; a look switch swaps the picture and colours in place.
- **The light stops at 0.78 of full** — at full light the white dots merge into a flat white block; capped,
  the brightest dots touch and leave small cyan stars between them, as in the reference.
- **On glass the clearing behind text is padded and softer** — the ink look's tight clearing showed as a cyan
  rectangle on the smooth glass gradient; reaching past the words and fading over 1.8× the edge keeps one
  gradient while small type stays on clean cyan.
- **The smooth CSS glass leaves the site's heroes** — before the first frame and without WebGL a still CSS dot
  screen stands in for both looks, so the page never morphs from smooth glass into dots. The share card keeps
  the smooth glass as its no-WebGL stand-in. `GlassBackdrop` stays in `@degen/ui` for the apps; the OG images
  are unchanged.
- **The page emblem hides once the print is live** — its white rings disappear in white dots; the print is the
  page hero's picture, as in the ink look.

## waitlist · Straight rib lines and a page print on glass — 2026-12-21

- **Ribs print as dot columns** — the owner found the vertical lines of the reference banner too faint at the
  top of the glass heroes. A rib is now four dot columns with a lit first column (a line of fine dots even on
  solid cyan) and a shaded last one, and the glass screen samples the light at each dot's centre, so every
  column is one even line of round dots instead of slivers cut by a soft edge.
- **Glass gets a page print** — the owner did not like the flat cyan between the heroes. `PageField` now prints
  in both looks: on glass the same fluted glass at half the light and 85% opacity, calmer behind the reading
  column (0.5 on desktop, 0.6 on phones, where the text spans the screen). Its ribs share the heroes' grid, so a
  hero fades into it without a seam.

## waitlist · The glass page print is smoke, not ribs — 2026-12-21

- **Under the sections glass prints the ink look's smoke in white dots** — the owner found the fluted glass
  carried down the whole page too much, liked the sharper ribs in the heroes, and asked for a calm, clean
  page print like the ink look's. `PageField` prints one picture (large marbled smoke, fine 45° dots, calmer
  behind the reading column) in both looks and only swaps the colours: white dots on the glass cyan at 70%
  opacity, pale cyan on sky paper as before. The ribs stay in heroes and bands.

## waitlist · An even light for the glass print — 2026-12-21

- **The glass light is nearly even** — the owner found too much white on the right of the glass heroes (the
  light rose to merged dots there, and the clearing behind text left that side as the only print). The light
  now runs from 0.2 to 0.32 across the width, capped at 0.46, so dots stay under about half a cell everywhere
  and the ribs carry the picture. The reference banner's full cyan-to-white ramp is dropped for this.
- **Gentler, tighter clearing behind text** — at 0.8 of the ink strength, with a short pad and edge, the dots
  behind words shrink to specks and the lit rib lines keep running through, so the print reads as one even
  sheet and the text stays clean.
- **Rings at half strength on glass** — at full strength a ring merged the dots it crossed into a white band,
  most of all on phones where the mark sits near the top.
- **Share card** — the same even print, a little dimmer (`gain` 0.8), cleared behind the spot and its lines
  on the left; the name and handle get a halo of the page cyan, since the print runs on behind them.

## waitlist · Scattered glass, and the ink hero print down the page — 2026-12-21

- **Glass lights up in scattered patches** — the owner found the even light far too white and asked for
  chaotic placement with much less white and lines that still show somewhere. Most of the glass is now clean
  cyan; a slow warped noise (fbm, sampled per rib column so patches keep the fluted look) lights loose patches
  up to 0.36, and about two in five ribs carry a broken lit line in runs of varying length. The light no longer
  rises to one side at all. The share card drops its 0.8 dimming, since the print is sparse on its own.
- **Ink page print is the page's own hero picture** — the owner asked for the top pattern across the whole
  site, only less contrasting. `PageField` reads the scene and seed from the first hero canvas (`data-scene`,
  `data-seed`) and prints that picture at the hero's dot size and picture scale; cumulus get a low horizon so
  they fill the screen. Softer than the hero: plain `--maw-cyan` dots (no ink where dots merge) at 45% opacity.
  Reading the DOM keeps the page's scene in one place (its hero) instead of a second map in `SiteShell`.
- **Glass page print unchanged** — white marbled smoke in fine dots at 70%; the owner's notes were about the
  heroes there.

## waitlist · Clouds on the ink home page — 2026-12-22

- **The ink home hero prints cumulus, not the whirlpool** — the owner wanted the home page to match the
  other pages. Clouds rise from a low horizon (0.3, seed 7) so they reach around the title on a tall hero;
  the page print follows the hero, so the clouds run on down the page.
- **The mark is cleared like text** — the whirlpool left an empty throat for the mark; clouds do not, and on
  phones a dark cloud sat behind it. `textBox` now also counts elements flagged `[data-keep]`, and the lens
  carries the flag, so the print clears around the mark as it does around the words.
- **The 404 and the ink share card keep the whirlpool** — the ask was the home page.

## waitlist · A brighter ink look — 2026-12-22

- **Deeper sky paper** — the owner asked for the ink look a little brighter. `--maw-sky` goes from `#C4ECFA` to
  `#B0E6FB` (and `MAW_COLORS.sky`): a more saturated sky, still pale enough for ink type (secondary text stays
  above 9:1) and white cards still stand off it. Only the waitlist's ink look, its share card and its
  `theme-color` use this constant. Compared side by side with `#B3E7FB` and `#A3E2FA`; the deeper one read
  too blue under the white cards.
- **Page print at 60%** — the hero's picture down the page reads a little stronger, still well under the hero.
- **The dots keep `--maw-cyan`** — a brighter dot colour would need a new brand constant; the paper and the
  page print were enough for "a little brighter".

## waitlist · More white in the glass look — 2026-12-22

- **More dots in the glass heroes** — the owner found the scattered print too empty. The patches start at a
  lower noise level (0.39 instead of 0.5) and about half of the ribs carry a broken lit line. The cap on dot
  size stays, so patches grow in area and never merge into the white block the owner rejected earlier.
- **Brighter clouds behind the sections** — the glass page print goes to 95% opacity, gain 0.8 and 7 px cells
  (from 70%, 0.62 and 6 px). A gain of 0.95 was tried and merged into solid white at the screen edges. On phones the clearing behind the
  reading column is 0.7 on glass (0.4 on ink), since text there sits right on the clouds.

## waitlist · A transition after the home hero — 2026-12-22

- **The manifesto sits on a sheet** — the owner found no transition after the first screen, one continuous
  page. The section under the hero is now one plain colour (ice on glass, the brand cyan in ink) and the dots
  of the page grow into it and shrink back out, so the change is made of the site's own halftone, close to the
  cyan-to-white banner the owner gave as the reference.
- **Edges are WebGL fields, not SVG** — ribs at different heights need thousands of dots, too heavy for
  prerendered markup; the renderer already prints them, drifts them slowly and stops off screen.
- **One sheet a page** — more would turn the break into a pattern; other pages keep their heroes as they are.

## waitlist · Blocks with transactions, two spellings of one address — 2026-12-22

- **Blocks show what is in them** — the owner found the moving blocks unclear and the tilted FINAL under them
  crooked. A block is now a card with four named transactions; loose ones slide into the open block, and the
  commit line closes it with a straight Final footer inside the card. Kinds only, no heights or amounts, so the
  drawing does not imitate a feed (03 §10).
- **A state tick instead of a CSS loop** — a loop of one step needs identical blocks. A one-second React tick
  gives each block its own transactions; all blocks sit on one moving belt, since separate transitions drifted
  apart on a loaded device.
- **Text and emoji are two equal plates that swap** — the emoji line read as decoration under the address. Now
  both forms have the same size and weight, trade places once when they come into view, and a button between
  them ("Same account") does it again. The legend of the text form stays on `/chain/` only.

## waitlist, ui · One-line addresses, a readable top bar — 2026-12-22

- **Both address forms sit on one line** — the owner asked for it. The type is sized by the plate (container
  units), so 42 characters and 22 emoji both run edge to edge at any width. That needs the full card width, so
  the plates are always stacked; the side-by-side layout of `/chain/` is gone. The emoji lose their tiles here
  only: the wallet keeps the tiled grid, where people compare emoji one by one.
- **The site's bars are 92% ice** — halftone dots showed through the menu and its text was hard to read.
- **`-webkit-backdrop-filter` goes before `backdrop-filter`** — in the reverse order Lightning CSS drops the
  standard property, so Chrome showed bars, overlays, buttons and toasts of `@degen/ui` without blur. Fixed in
  the four component files, with a test on the order.

## waitlist · Fixes from the design audit — 2026-12-22

- **Small type leaves the print** — measured over the real pixels, captions under the app icons fell to 1:1 on the
  dark blots of the ink look, and the spec sheet flickered on the dots. Both now sit on a card; the picture itself is
  unchanged, because the owner wants it bright.
- **Reveal starts below the fold and has no stagger on phones** — a flick used to land on an empty screen for about
  half a second.
- **The caption about rings is tied to the ring canvas** — with the halftone running no ring is drawn, so the line
  "Each ring is a block" described nothing.
- **An unknown refusal of the waitlist API reads in plain words** — the SDK message ("request failed with HTTP 404")
  is for developers.
- **Top bar and footer align with the page grid** — on a 1920 px screen the logo stood 364 px left of the headline.

## waitlist, ui · One look: glass — 2026-12-22

- **The site keeps glass only** — the owner picked it after comparing both looks on the real pages. The switch,
  `?look=`, the pre-paint script, the ink scenes of the halftone shader, the ink share card and `--maw-sky` are
  deleted rather than hidden: a second look doubled every visual check. Git history keeps them (last in 1ad71c3).
- **A saved ink choice is ignored** — the script that read it is gone, so everyone lands on glass.
- **Small type gets a card or a glow, the picture stays bright** — the owner wants bright clouds, so the page print
  is not dimmed. The bonding curve, its stages, the stack and the privacy lists moved onto cards; leads and
  eyebrows that stand on the page have a glow of the page cyan.
