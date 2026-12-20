# MAW Chain

An L1 for memecoin traders with its own `maw1…` address format, plus the whole product ecosystem around it:
wallet, swap, bridge, trading terminal, screener, memecoin launchpad, NFT market, explorer and faucet, names, hub and
docs, testnet campaign. Everything shares one config, one SDK, one indexer and one design system.

> **Testnet. Tokens have no value. Not financial advice.**
> `degen` is the internal code name (Go module, package scopes, the `degend` binary). The public name, address
> prefix, ticker and domain live only in [`packages/config/chain.json`](packages/config/chain.json) and are renamed
> with `pnpm rename` (see below).
>
> Contributing: [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md), never in public
> issues.

## Map

| Product                                  | Folder                             | Local port                  | Production URL         | Block    |
| ---------------------------------------- | ---------------------------------- | --------------------------- | ---------------------- | -------- |
| Chain `degend` (RPC / p2p / REST / gRPC) | `chain/`                           | 26657 / 26656 / 1317 / 9090 | `rpc.` `rest.` `grpc.` | P01–P04  |
| Indexer API + WS                         | `services/api`, `services/indexer` | 8080                        | `api.`                 | P06      |
| Faucet service                           | `services/faucet`                  | 8090                        | `faucet./api`          | P09      |
| Postgres / Redis (localnet)              | `infra/localnet`                   | 5432 / 6379                 | internal               | P00      |
| Hub                                      | `apps/hub`                         | 3000                        | apex                   | P16      |
| Wallet (web)                             | `apps/wallet-web`                  | 3001                        | `wallet.`              | P08      |
| Wallet (Chrome extension)                | `apps/wallet-ext`                  | —                           | Chrome Web Store       | P08      |
| Swap                                     | `apps/swap`                        | 3002                        | `swap.`                | P10      |
| Pump (launchpad)                         | `apps/pump`                        | 3003                        | `pump.`                | P11      |
| Screener                                 | `apps/screener`                    | 3004                        | `screener.`            | P12      |
| Terminal                                 | `apps/trade`                       | 3005                        | `trade.`               | P13      |
| Bridge                                   | `apps/bridge`                      | 3006                        | `bridge.`              | P14      |
| NFT market                               | `apps/nft`                         | 3007                        | `nft.`                 | P15      |
| Scan (explorer)                          | `apps/scan`                        | 3008                        | `scan.`                | P09      |
| Faucet (UI)                              | `apps/faucet`                      | 3009                        | `faucet.`              | P09      |
| Quests                                   | `apps/quests`                      | 3010                        | `quests.`              | P17      |
| Docs                                     | `apps/docs`                        | 3011                        | `docs.`                | P16      |
| Names                                    | `apps/names`                       | 3012                        | `names.`               | P16      |
| Waitlist (pre-launch site, Cloudflare)   | `apps/waitlist`                    | 3013                        | `waitlist.` or apex    | waitlist |
| Storybook (`@degen/ui`)                  | `packages/ui`                      | 6006                        | —                      | P07      |
| UI kit demo page (`@degen/ui`)           | `packages/ui/demo`                 | 6007                        | —                      | P07      |

Ports and domains come from `@degen/config` (`APP_PORTS`, `APP_URLS`, `ENDPOINTS`); the table mirrors
`docs/knowledge/00-overview.md` §6. Shared packages: `@degen/config` → `@degen/types` → `@degen/sdk` →
`@degen/react` → `@degen/ui` (plus `@degen/proto-ts`, `@degen/wallet-core`).

## Quick start

Requirements: Node 22 LTS, pnpm 12 (via corepack), Docker with compose v2.24+, Go (for the Go checks). Step-by-step
setup: [SETUP.md](SETUP.md).

```bash
corepack enable          # pnpm version comes from "packageManager"
pnpm i
pnpm codegen             # chain.json → TS + Go + chain-info.json + localnet env
pnpm lint && pnpm typecheck && pnpm test
pnpm dev:stack           # localnet: postgres + redis (+ degend after P01, + indexer/api after P06)
```

## Commands

| Command                                                                                    | What                                                                                   |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `pnpm i`                                                                                   | install dependencies                                                                   |
| `pnpm codegen`                                                                             | regenerate everything derived from `packages/config/chain.json`                        |
| `pnpm codegen:check`                                                                       | codegen + fail if git shows a diff                                                     |
| `pnpm config:validate`                                                                     | validate `chain.json` against `chain.schema.json`                                      |
| `pnpm rename --name "<Brand>" --prefix <hrp> --denom <u…> --display <TICKER> --domain <d>` | rebrand: edits `chain.json`, runs codegen + `brand:build`, prints the freeze list      |
| `pnpm brand:build`                                                                         | rebuild the wordmark and `brand/` + `brand/export/` from `chain.json` (P07)            |
| `pnpm vectors:check`                                                                       | Go ↔ TS test vectors vs. roadmap statuses                                              |
| `pnpm go:params-check`                                                                     | gofmt + vet + build the generated Go `params` package                                  |
| `pnpm lint` / `pnpm format` / `pnpm format:check`                                          | ESLint (flat config) / Prettier                                                        |
| `pnpm typecheck`                                                                           | `tsc --noEmit` in every package + repo scripts                                         |
| `pnpm test`                                                                                | Vitest in every package + repo-level tests (`tests/`)                                  |
| `pnpm build`                                                                               | build every app (Turborepo)                                                            |
| `pnpm dev --filter <app>`                                                                  | one app on its port (once the app exists)                                              |
| `pnpm dev:stack` / `dev:stack:down` / `dev:stack:reset`                                    | localnet up (waits for health, prints URLs) / stop / wipe volumes and recreate genesis |
| `pnpm e2e`                                                                                 | Playwright against the running localnet                                                |

### Servers (P04)

Deploying devnet/testnet to VPS, external validators and runbooks: [infra/README.md](infra/README.md), step-by-step in
[infra/SETUP.md](infra/SETUP.md). Short version:

```bash
pip install -r infra/ansible/requirements.txt
cd infra/ansible && ./deploy.sh devnet --bootstrap root   # IPs in inventory/devnet/hosts.ini
infra/test/e2e/run.sh all                                 # the same deploy rehearsed on docker "VPS"
```

## Repository layout

```
DECISIONS.md, SETUP.md
docs/knowledge/   00–04 knowledge base (source of truth for contracts)
packages/         config, types, proto-ts, sdk, react, ui, wallet-core
chain/            Go: degend (app/params is generated by `pnpm codegen`)
services/         indexer, api, faucet, bridge-attester, tg-bot
contracts/        solana-bridge (Anchor), evm-bridge (Foundry)
apps/             hub, wallet-web, wallet-ext, swap, pump, trade, screener, nft, bridge, scan, faucet, names, quests, docs, waitlist
infra/            ansible, public (install.sh, peers.json), monitoring, runbooks, test/e2e, localnet
tests/, scripts/  repo-level tests and maintenance scripts
```

Folders whose block has not started contain only a `package.json` and a README with the block goal.

## Rules (short)

- Network parameters only from `@degen/config` (Go: `chain/app/params`). Never hardcode name, prefix, denom, chain ID,
  domains or ports.
- Contracts live in `docs/knowledge/01-chain-spec.md` (chain) and `02-interfaces.md` (API, DTO, WS, provider, links).
  Change a contract → update the file + its changelog + list the affected blocks.
- Money is integer base units only (`BigInt` / `sdk.Int`), never floats. User keys never leave the client.
- Apps never call `fetch` directly (ESLint enforces it): everything goes through `@degen/sdk` / `@degen/react`.
- Full rules: [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md).

## Roadmap

Status of every block, milestones and the freeze list: [docs/knowledge/04-roadmap.md](docs/knowledge/04-roadmap.md).
Decisions and pinned versions: [DECISIONS.md](DECISIONS.md).
