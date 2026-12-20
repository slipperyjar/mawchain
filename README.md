<div align="center">

<a href="https://mawchain.com"><img src=".github/assets/hero.webp" width="100%" alt="MAW Chain. A layer-1 built for fast markets. One-second final blocks. Your own address: maw1…"></a>

<br>
<br>

<a href="https://mawchain.com"><img src=".github/assets/badges/website.png" height="30" alt="Website: mawchain.com"></a>
<a href="https://x.com/mawchain"><img src=".github/assets/badges/x.png" height="30" alt="X: @mawchain"></a>
<a href="docs/knowledge/04-roadmap.md"><img src=".github/assets/badges/testnet.png" height="30" alt="Testnet: pre-launch"></a>

<a href="https://github.com/slipperyjar/mawchain/actions/workflows/ci.yml"><img src="https://github.com/slipperyjar/mawchain/actions/workflows/ci.yml/badge.svg?branch=main" height="20" alt="CI"></a>
<img src=".github/assets/badges/cosmos-sdk.png" height="20" alt="Cosmos SDK 0.53">
<img src=".github/assets/badges/cometbft.png" height="20" alt="CometBFT 0.38">
<img src=".github/assets/badges/go.png" height="20" alt="Go 1.26">
<img src=".github/assets/badges/node.png" height="20" alt="Node 22 LTS">
<img src=".github/assets/badges/typescript.png" height="20" alt="TypeScript strict">

<h3>
  <a href="https://mawchain.com">Website</a>
  <span>&nbsp;·&nbsp;</span>
  <a href="https://x.com/mawchain">X</a>
  <span>&nbsp;·&nbsp;</span>
  <a href="#quick-start">Quick start</a>
  <span>&nbsp;·&nbsp;</span>
  <a href="docs/knowledge/01-chain-spec.md">Chain spec</a>
  <span>&nbsp;·&nbsp;</span>
  <a href="CONTRIBUTING.md">Contributing</a>
  <span>&nbsp;·&nbsp;</span>
  <a href="SECURITY.md">Security</a>
</h3>

</div>

> [!WARNING]
> **Testnet. Tokens have no value. Not financial advice.** MAW Chain is pre-launch software: the network, the
> faucet and the bridge are test systems, and nothing here should hold real funds.

## What is MAW Chain

MAW Chain is a layer-1 for memecoin traders, with its own `maw1…` address format and a full set of apps built
around it: a wallet, swap, bridge, trading terminal, screener, memecoin launchpad, NFT market, explorer and faucet,
names, a hub and docs. One config, one SDK, one indexer and one design system tie them together, so a coin
launched in the morning is tradable, tracked and searchable in every app a block later.

<table>
  <tr>
    <td width="33%" valign="top">
      <b>One-second final blocks</b><br>
      <sub>CometBFT commits each block once. No reorgs: the indexer publishes as soon as a block is final.</sub>
    </td>
    <td width="33%" valign="top">
      <b>Your own <code>maw1…</code> address</b><br>
      <sub>Derived from your seed phrase, with an optional emoji form: 22 emoji with a built-in checksum.</sub>
    </td>
    <td width="33%" valign="top">
      <b>Launch in one transaction</b><br>
      <sub>Coins start on a bonding curve. When the curve sells out, the coin graduates into a pool in the same block.</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <b>Native modules, no VM</b><br>
      <sub>Token registry, pools, launchpad, names, NFT drops and market, bridge: all in Go, all on chain.</sub>
    </td>
    <td width="33%" valign="top">
      <b>Keys stay on your device</b><br>
      <sub>The wallet and trading wallets live in your browser. No server ever holds a user key.</sub>
    </td>
    <td width="33%" valign="top">
      <b>Integer money only</b><br>
      <sub>Every amount is an integer of base units, on chain and in the apps. Rounding always favors the pool.</sub>
    </td>
  </tr>
</table>

## Ecosystem

Thirteen apps, one address, one design.

<table>
  <tr>
    <th colspan="3" align="left"><sub>HOLD AND MOVE</sub></th>
  </tr>
  <tr>
    <td width="60" align="center"><img src=".github/assets/apps/wallet.png" width="44" alt=""></td>
    <td><b>Wallet</b><br>Your keys, your <code>maw1…</code> address. Browser extension and web, with every signature spelled out.</td>
    <td><code>apps/wallet-ext</code><br><code>apps/wallet-web</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/faucet.png" width="44" alt=""></td>
    <td><b>Faucet</b><br>Test coins for gas. One claim per X account and per address every 24 hours.</td>
    <td><code>apps/faucet</code><br><code>services/faucet</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/names.png" width="44" alt=""></td>
    <td><b>Names</b><br>Readable names instead of long addresses, with records and an NFT avatar.</td>
    <td><code>apps/names</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/bridge.png" width="44" alt=""></td>
    <td><b>Bridge</b><br>Assets in from Solana devnet and Base Sepolia, signed by federated attesters.</td>
    <td><code>apps/bridge</code><br><code>contracts/</code></td>
  </tr>
  <tr>
    <th colspan="3" align="left"><sub>TRADE</sub></th>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/swap.png" width="44" alt=""></td>
    <td><b>Swap</b><br>Pools for any pair, routed in up to three hops. Slippage and route shown before you sign.</td>
    <td><code>apps/swap</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/trade.png" width="44" alt=""></td>
    <td><b>Terminal</b><br>A terminal for fast hands: Pulse columns, one-tap trades, positions and PnL.</td>
    <td><code>apps/trade</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/screener.png" width="44" alt=""></td>
    <td><b>Screener</b><br>Every pair, trend and risk flag in one table. Paid boosts never touch trending.</td>
    <td><code>apps/screener</code></td>
  </tr>
  <tr>
    <th colspan="3" align="left"><sub>LAUNCH</sub></th>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/pump.png" width="44" alt=""></td>
    <td><b>Pump</b><br>Launch a coin on a bonding curve in one transaction. Creators earn a share of curve fees.</td>
    <td><code>apps/pump</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/nft.png" width="44" alt=""></td>
    <td><b>NFT Market</b><br>Mint drops, list, sweep up to 20 items and make offers. Royalties enforced by the chain.</td>
    <td><code>apps/nft</code></td>
  </tr>
  <tr>
    <th colspan="3" align="left"><sub>SEE EVERYTHING</sub></th>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/scan.png" width="44" alt=""></td>
    <td><b>Scan</b><br>Every block, transaction, coin and name, decoded into plain language.</td>
    <td><code>apps/scan</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/hub.png" width="44" alt=""></td>
    <td><b>Hub</b><br>Network home: live stats, status and adding the network to your wallet in one tap.</td>
    <td><code>apps/hub</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/quests.png" width="44" alt=""></td>
    <td><b>Quests</b><br>Missions that walk you through every app. Points have no promised value.</td>
    <td><code>apps/quests</code></td>
  </tr>
  <tr>
    <td align="center"><img src=".github/assets/apps/docs.png" width="44" alt=""></td>
    <td><b>Docs</b><br>Guides for users and builders, SDK and API references, the chain spec.</td>
    <td><code>apps/docs</code></td>
  </tr>
</table>

## Architecture

<img src=".github/assets/architecture.webp" width="100%" alt="Architecture: the apps call the shared SDK packages; the SDK sends transactions and direct queries to the RPC, REST and gRPC nodes, and reads lists, charts and live updates from the Indexer API; the indexer ingests blocks and events from the layer-1, which runs Cosmos SDK 0.53 and CometBFT 0.38 with the x/token, x/amm, x/launchpad, x/names, x/nftlaunch, x/nftmarket and x/bridge modules; federated attesters connect the bridge to Solana devnet and Base Sepolia.">

- **The chain is the source of truth for money.** The indexer is the source of truth for display: lists, charts,
  stats and PnL. Before signing, apps re-check what matters with a direct chain query.
- **Only a user's key writes to the chain.** Transactions are signed in the wallet or a trading wallet in the
  browser; no server stores user keys.
- **One source per concern.** Network parameters live in [`chain.json`](packages/config/chain.json), DTOs in
  `@degen/types`, client logic in `@degen/sdk`, the look in `@degen/ui`.
- **Specs before code.** The chain contract is [`01-chain-spec.md`](docs/knowledge/01-chain-spec.md), the API,
  wallet provider and links are [`02-interfaces.md`](docs/knowledge/02-interfaces.md).

## Quick start

Requirements: Node 22 LTS, pnpm (through corepack), Docker with compose v2.24+ and Go. Step-by-step setup is in
[SETUP.md](SETUP.md).

```bash
git clone https://github.com/slipperyjar/mawchain && cd mawchain
corepack enable          # the pnpm version comes from "packageManager"
pnpm i
pnpm codegen             # chain.json → TS + Go + chain-info.json + localnet env
pnpm lint && pnpm typecheck && pnpm test
pnpm dev:stack           # localnet: degend + postgres + redis + indexer + api
pnpm dev --filter <app>  # one app on its port, e.g. pnpm dev --filter @degen/swap
```

<details>
<summary><b>All commands</b></summary>
<br>

| Command                                                                                    | What                                                                                   |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `pnpm i`                                                                                   | install dependencies                                                                   |
| `pnpm codegen`                                                                             | regenerate everything derived from `packages/config/chain.json`                        |
| `pnpm codegen:check`                                                                       | codegen + fail if git shows a diff                                                     |
| `pnpm config:validate`                                                                     | validate `chain.json` against `chain.schema.json`                                      |
| `pnpm rename --name "<Brand>" --prefix <hrp> --denom <u…> --display <TICKER> --domain <d>` | rebrand: edits `chain.json`, runs codegen + `brand:build`, prints the freeze list      |
| `pnpm brand:build`                                                                         | rebuild the wordmark and `brand/` + `brand/export/` from `chain.json`                  |
| `pnpm vectors:check`                                                                       | Go ↔ TS test vectors vs. roadmap statuses                                              |
| `pnpm go:params-check`                                                                     | gofmt + vet + build the generated Go `params` package                                  |
| `pnpm lint` / `pnpm format` / `pnpm format:check`                                          | ESLint (flat config) / Prettier                                                        |
| `pnpm typecheck`                                                                           | `tsc --noEmit` in every package + repo scripts                                         |
| `pnpm test`                                                                                | Vitest in every package + repo-level tests (`tests/`)                                  |
| `pnpm build`                                                                               | build every app (Turborepo)                                                            |
| `pnpm dev --filter <app>`                                                                  | one app on its port                                                                    |
| `pnpm dev:stack` / `dev:stack:down` / `dev:stack:reset`                                    | localnet up (waits for health, prints URLs) / stop / wipe volumes and recreate genesis |
| `pnpm e2e`                                                                                 | Playwright against the running localnet                                                |
| `make -C chain test` / `make -C chain localnet`                                            | Go tests + vectors / a single node from scratch                                        |

</details>

<details>
<summary><b>Ports and URLs</b></summary>
<br>

| Product                                  | Folder                             | Local port                  | Production URL         |
| ---------------------------------------- | ---------------------------------- | --------------------------- | ---------------------- |
| Chain `degend` (RPC / p2p / REST / gRPC) | `chain/`                           | 26657 / 26656 / 1317 / 9090 | `rpc.` `rest.` `grpc.` |
| Indexer API + WS                         | `services/api`, `services/indexer` | 8080                        | `api.`                 |
| Faucet service                           | `services/faucet`                  | 8090                        | `faucet./api`          |
| Postgres / Redis (localnet)              | `infra/localnet`                   | 5432 / 6379                 | internal               |
| Hub                                      | `apps/hub`                         | 3000                        | apex                   |
| Wallet (web)                             | `apps/wallet-web`                  | 3001                        | `wallet.`              |
| Wallet (browser extension)               | `apps/wallet-ext`                  | —                           | extension store        |
| Swap                                     | `apps/swap`                        | 3002                        | `swap.`                |
| Pump (launchpad)                         | `apps/pump`                        | 3003                        | `pump.`                |
| Screener                                 | `apps/screener`                    | 3004                        | `screener.`            |
| Terminal                                 | `apps/trade`                       | 3005                        | `trade.`               |
| Bridge                                   | `apps/bridge`                      | 3006                        | `bridge.`              |
| NFT market                               | `apps/nft`                         | 3007                        | `nft.`                 |
| Scan (explorer)                          | `apps/scan`                        | 3008                        | `scan.`                |
| Faucet (UI)                              | `apps/faucet`                      | 3009                        | `faucet.`              |
| Quests                                   | `apps/quests`                      | 3010                        | `quests.`              |
| Docs                                     | `apps/docs`                        | 3011                        | `docs.`                |
| Names                                    | `apps/names`                       | 3012                        | `names.`               |
| Pre-launch site (Cloudflare)             | `apps/waitlist`                    | 3013                        | `waitlist.` or apex    |
| Storybook (`@degen/ui`)                  | `packages/ui`                      | 6006                        | —                      |
| UI kit demo page (`@degen/ui`)           | `packages/ui/demo`                 | 6007                        | —                      |

Ports and domains come from `@degen/config` (`APP_PORTS`, `APP_URLS`, `ENDPOINTS`); the table mirrors
[`00-overview.md`](docs/knowledge/00-overview.md) §6. Shared packages: `@degen/config` → `@degen/types` →
`@degen/sdk` → `@degen/react` → `@degen/ui` (plus `@degen/proto-ts`, `@degen/wallet-core`).

</details>

<details>
<summary><b>Repository layout</b></summary>
<br>

```
docs/knowledge/   00–04 knowledge base (source of truth for contracts)
packages/         config, types, proto-ts, sdk, react, ui, wallet-core
chain/            Go: degend (app/params is generated by `pnpm codegen`)
services/         indexer, api, faucet, bridge-attester, tg-bot
contracts/        solana-bridge (Anchor), evm-bridge (Foundry)
apps/             hub, wallet-web, wallet-ext, swap, pump, trade, screener, nft, bridge, scan, faucet, names,
                  quests, docs, waitlist
infra/            ansible, public (install.sh, peers.json), monitoring, runbooks, test/e2e, localnet
brand/            generated brand kit: mark, wordmark, favicons, social cards
tests/, scripts/  repo-level tests and maintenance scripts
```

`degen` is the internal code name (Go module, package scopes, the `degend` binary). The public name, address
prefix, ticker and domain live only in [`packages/config/chain.json`](packages/config/chain.json) and change with
`pnpm rename`.

</details>

<details>
<summary><b>Run a node or a validator</b></summary>
<br>

Deploying devnet and testnet nodes to servers, external validators and runbooks: [infra/README.md](infra/README.md),
step by step in [infra/SETUP.md](infra/SETUP.md).

```bash
pip install -r infra/ansible/requirements.txt
cd infra/ansible && ./deploy.sh devnet --bootstrap root   # IPs in inventory/devnet/hosts.ini
infra/test/e2e/run.sh all                                 # the same deploy rehearsed on docker "VPS"
```

</details>

## Contributing

Work happens on `dev`; every change reaches `main` through a pull request. Before you start, read
[CONTRIBUTING.md](CONTRIBUTING.md). The short version:

- Network parameters come only from `@degen/config` (Go: `chain/app/params`). Never hardcode the name, prefix,
  denom, chain ID, domains or ports.
- Change a contract: update [`01-chain-spec.md`](docs/knowledge/01-chain-spec.md) or
  [`02-interfaces.md`](docs/knowledge/02-interfaces.md), add a changelog row and list what it affects.
- Money is integer base units only (`BigInt` / `sdk.Int`), never floats. User keys never leave the client.
- Apps never call `fetch` directly: everything goes through `@degen/sdk` and `@degen/react`.

Status of every part, milestones and the freeze list: [04-roadmap.md](docs/knowledge/04-roadmap.md). Decisions and
pinned versions: [DECISIONS.md](DECISIONS.md).

## Security

Found a vulnerability? Please do not open a public issue. Report it privately through the **Security** tab
(**Report a vulnerability**); the details are in [SECURITY.md](SECURITY.md).

<br>

<div align="center">

<a href="https://mawchain.com"><img src=".github/assets/mark.png" width="56" alt="MAW Chain"></a>

<sub><b>MAW Chain</b> · <a href="https://mawchain.com">mawchain.com</a> · <a href="https://x.com/mawchain">@mawchain</a></sub>
<br>
<sub>Testnet. Tokens have no value. Not financial advice.</sub>

</div>
