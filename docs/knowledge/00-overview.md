# 00 · Degen Chain: overview, architecture, shared rules

> **`degen` is a working code name.** The public name, address prefix, ticker and domain are set in one file, `packages/config/chain.json`; after editing it run `pnpm codegen`. Hardcoding them anywhere else is forbidden. The final values are frozen before the public testnet (see 04-roadmap §4).

---

## §1. What we are building

**Degen Chain** is an L1 testnet for trenchers, i.e. memecoin traders. Its properties:
- blocks roughly once a second, instant finality, near-zero fees;
- **its own address format** `maw1…`: neither 0x nor Solana's base58;
- its own products instead of scattered services. On other chains a trader assembles a stack of separate wallets, swaps, bridges, terminals, screeners, launchpads and NFT markets. Here all of it is our own and tied together by a shared config, SDK, indexer and design system.

**Testnet goal:** run the network under load, debug the products, and gather early users and validators through a points campaign (P17).

**The DEGEN token is worth nothing on testnet.** This must be visible across the whole UI.

---

## §2. Ecosystem map

| Product | Kind | Subdomain | Block | Essence |
|---|---|---|---|---|
| Degen Chain | — | `rpc.` `rest.` `grpc.` | P01–P04 | an L1 on Cosmos SDK with native modules |
| Degen Wallet | wallet | `wallet.` + Chrome extension | P08 | seed phrase, sending, tokens, NFTs, names, dApp connection |
| Degen Swap | DEX aggregator and AMM | `swap.` | P10 | AMM pools, routing, liquidity |
| Degen Bridge | cross-chain bridge | `bridge.` | P14 | Solana devnet and Base Sepolia ↔ Degen (IBC in the backlog) |
| Degen Terminal | trading terminal | `trade.` | P13 | Pulse, fast trades, trading wallets, PnL, wallet tracking |
| Degen Screener | pair screener | `screener.` | P12 | public pair tables, trends, charts, a public API |
| Degen Pump | memecoin launchpad | `pump.` | P11 | token launch on a bonding curve with graduation into the AMM |
| Degen Market | NFT marketplace | `nft.` | P15 | NFT launchpad and marketplace |
| Degen Scan + Faucet | explorer and faucet | `scan.` `faucet.` | P09 | explorer and test DEGEN distribution |
| Degen Names | name service | `names.` (and inside the wallet) | P03, P16 | `anon.degen` names |
| Hub + Docs | — | apex, `docs.` | P16 | the network home page, status, guides, documentation |
| Quests | quest campaign | `quests.` | P17 | the testnet campaign: tasks, points, referrals |
| Waitlist (pre-launch site) | a launch waitlist | `waitlist.` (or the apex before launch) | block `waitlist` | the network name, a waitlist line (X sign-in, a spot, a share card), animated pages about the chain and the products; Cloudflare Worker + D1 |
| Degen Bot (optional) | Telegram trading bot | Telegram | P18 | a trading bot (testnet only) |
| Indexer API | indexer and data API | `api.` `media.` | P06 | REST and WS for all apps |

We do not use other projects' brands or logos in the UI, the code or marketing.

---

## §3. Architecture

```
                        ┌──────────────────────── apps (Vite SPA, Netlify) ────────────────────────┐
  user ── browser ──►   │ hub  wallet  swap  pump  trade  screener  nft  bridge  scan  faucet  quests │
                        └───────────────┬───────────────────────────────┬──────────────────────────┘
                                        │ @degen/sdk (+ @degen/react)   │
                     tx / simulate /    │                               │ lists, charts, stats,
                     direct queries     ▼                               ▼ search, social, media
                       ┌────────────────────────┐        ┌────────────────────────────────────┐
                       │ RPC / REST / gRPC nodes│        │ Indexer API  api.{DOMAIN}  (REST+WS)│
                       │  (nginx, rate limits)  │        │ Fastify · Postgres · Redis · R2/S3  │
                       └───────────┬────────────┘        └──────────────▲─────────────────────┘
                                   │ p2p                                │ blocks + events
              ┌────────────────────┴───────────────┐                    │ (ingester)
              │ validators ×4+   seed   sentries    │────────────────────┘
              │ degend (Cosmos SDK + CometBFT)      │
              │ x/token x/amm x/launchpad x/names   │◄─── bridge attesters/relayers ◄──► Solana devnet
              │ x/nftlaunch x/nftmarket x/bridge    │                                  ◄──► Base Sepolia
              └─────────────────────────────────────┘
  quests (Netlify Functions + Supabase) ──► Indexer internal API (checks of on-chain tasks)
  faucet service (hot key, MsgMultiSend) ──► RPC
```

**Principles:**
1. **The chain is the source of truth about money.** The indexer is the source of truth for display: lists, charts, statistics, PnL. Before signing a transaction the front end re-checks what matters (balance, reserves) with a direct chain query through the SDK.
2. **The chain can be written to only by a transaction signed with the user's key** (the wallet or a trading wallet in the browser). There are no servers that store user keys. The only exception is P18 (the bot); it is testnet-only and clearly marked.
3. **One source of truth per entity:** network parameters are `@degen/config`, DTOs are `@degen/types`, client logic is `@degen/sdk`, the look is `@degen/ui`.
4. **CometBFT has instant finality, there are no reorgs.** The indexer publishes data right after a block is committed.
5. **An honest testnet.** There are no USD prices; everything is counted in DEGEN. If USD is shown anywhere, it is a fixed rate from the config with a `SIM` badge.

---

## §4. Stack (fixed; change only through DECISIONS.md)

| Layer | Stack |
|---|---|
| Chain | Go, **Cosmos SDK** (the current stable line at the start of P01, target v0.53.x), CometBFT, ibc-go, scaffolding with **Ignite CLI v29+**, proto via `buf`. Exact versions are checked at the start and written to DECISIONS.md |
| Network logic | **Native Go modules**, no EVM or CosmWasm. Reasons: only `maw1…` addresses, cheap gas, typed events, one code base. CosmWasm is in the backlog |
| Indexer / API | TypeScript, Node 22 LTS, Fastify, `postgres.js`, `ioredis`, `ws`; PostgreSQL 16 (TimescaleDB optional), Redis 7; media in Cloudflare R2 or S3 |
| Front ends | Vite, React 19, TypeScript strict, TanStack Router + Query, Zustand, `motion`, Tailwind v4 on the `@degen/ui` tokens |
| Charts | TradingView **Lightweight Charts** in the brand style for candles; sparklines and small infographics in our own SVG. Chart.js and Recharts are forbidden |
| Wallet extension | Chrome MV3, the WXT framework, a core shared with the web wallet |
| Bridge | relayer/attester in TS; a Solana program in Anchor (devnet); an EVM contract in Foundry (Base Sepolia) |
| Docs | Astro Starlight |
| Quests | Netlify Functions + Supabase Postgres (server-side only), per the templates from the sites project |
| Waitlist (pre-launch site) | Cloudflare Workers Static Assets + D1 (SQLite) for the waitlist API, Turnstile; the owner chose Cloudflare for this site (DECISIONS.md, block `waitlist`) |
| Monorepo | pnpm workspaces + Turborepo; the Go module in `chain/` |
| Tests | `go test` + property-based (`pgregory.net/rapid`) + simulation; Vitest; Playwright e2e |
| Deploy | apps on Netlify, the pre-launch waitlist site on Cloudflare Workers (`wrangler deploy`); services (indexer, api, faucet, relayers) in Docker on VPS through Ansible; nodes through Ansible (P04) |

---

## §5. Monorepo structure

```
degen/
├─ DECISIONS.md                  # "**decision** — why" with the block ID
├─ docs/
│  └─ knowledge/00…04-*.md       # this context
├─ packages/
│  ├─ config/                    # chain.json, the ONLY source of parameters; codegen → TS and Go
│  │  ├─ chain.json
│  │  ├─ bridge.json             # bridge networks and assets per environment (P14, 02 §12.4)
│  │  ├─ vectors/                # shared Go↔TS test vectors (ta, amm, launchpad, merkle, adr036, bridge)
│  │  └─ src/generated.ts
│  ├─ types/                     # API DTOs and WS messages (from 02-interfaces §2–§4)
│  ├─ proto-ts/                  # generated TS types of the module protobufs
│  ├─ sdk/                       # @degen/sdk
│  ├─ react/                     # @degen/react (hooks on top of sdk + TanStack Query)
│  ├─ ui/                        # @degen/ui (tokens, fonts, components, icons, insignia)
│  ├─ wallet-core/               # the shared core of the web wallet and the extension (P08)
│  └─ bridge-kit/                # bridge payloads, contract ABI and program clients (P14)
├─ chain/                        # Go: degend
│  ├─ app/  cmd/degend/  proto/degen/<module>/v1/  x/<module>/
│  └─ scripts/ (localnet, genesis, upgrades)
├─ services/
│  ├─ indexer/                   # ingester + processors → Postgres/Redis
│  ├─ api/                       # REST + WS + auth + media + social
│  ├─ faucet/
│  ├─ bridge-attester/
│  └─ tg-bot/                    # optional (P18)
├─ contracts/
│  ├─ solana-bridge/             # Anchor
│  └─ evm-bridge/                # Foundry
├─ apps/
│  ├─ hub/ wallet-web/ wallet-ext/ swap/ pump/ trade/ screener/
│  ├─ nft/ bridge/ scan/ faucet/ names/ quests/ docs/
│  ├─ waitlist/                  # pre-launch site: Vite pages + Cloudflare Worker (worker/) + D1 (migrations/)
└─ infra/
   ├─ ansible/  docker/  monitoring/  localnet/  runbooks/
   └─ bridge-stand/              # E2E bench: localnet + anvil + solana-test-validator + 3 attesters (P14)
```

---

## §6. Ports (local) and domains

| What | Port | Production domain |
|---|---|---|
| CometBFT RPC / p2p | 26657 / 26656 | `rpc.{DOMAIN}` |
| REST (API) / gRPC | 1317 / 9090 | `rest.{DOMAIN}` / `grpc.{DOMAIN}:443` |
| Indexer API + WS | 8080 | `api.{DOMAIN}` |
| Faucet service | 8090 | `faucet.{DOMAIN}/api` |
| Postgres / Redis | 5432 / 6379 | internal |
| Bridge attester metrics | 9467 (stand: 9471–9473) | internal |
| Bridge E2E stand: anvil / solana-test-validator RPC, WS | 8545 / 8899, 8900 | — (Base Sepolia, Solana devnet in production) |
| hub | 3000 | `{DOMAIN}` |
| wallet-web | 3001 | `wallet.{DOMAIN}` |
| swap | 3002 | `swap.{DOMAIN}` |
| pump | 3003 | `pump.{DOMAIN}` |
| screener | 3004 | `screener.{DOMAIN}` |
| trade (terminal) | 3005 | `trade.{DOMAIN}` |
| bridge | 3006 | `bridge.{DOMAIN}` |
| nft | 3007 | `nft.{DOMAIN}` |
| scan | 3008 | `scan.{DOMAIN}` |
| faucet (UI) | 3009 | `faucet.{DOMAIN}` |
| quests | 3010 | `quests.{DOMAIN}` |
| docs | 3011 | `docs.{DOMAIN}` |
| names | 3012 | `names.{DOMAIN}` |
| waitlist (pre-launch site) | 3013 | `waitlist.{DOMAIN}`; `SITE_URL` / `WAITLIST_SITE_URL` move it to the apex before launch |
| storybook (@degen/ui) | 6006 | — |
| ui demo (@degen/ui) | 6007 | — |

`{DOMAIN}` comes from `chain.json → brand.domain`.

---

## §7. How blocks connect

- **A block** is one unit of work (P00–P19, `waitlist`) with a row in `04-roadmap.md §3`: what it depends on and what it gives others. The rules for delivering a block are in `CONTRIBUTING.md`.
- **Interfaces between blocks are described only in `02-interfaces.md`.** If a block changes a contract (DTO, endpoint, WS channel, provider, URL, event), it updates 02 (or 01 for module events and messages), writes a changelog entry and lists the affected blocks.
- If a dependency is not ready yet, we build a **mock strictly per the contract** (a `MOCK` flag in the app config) and note it in 04-roadmap.
- **Block status** is tracked in `04-roadmap.md §3`, **decisions** in `DECISIONS.md`.
- Every app imports packages in this order: `@degen/config` → `@degen/types` → `@degen/sdk` → `@degen/react` → `@degen/ui`. Direct `fetch` calls to the API or RPC in apps are forbidden: everything goes through the SDK.
- **Cross-navigation.** Any entity (token, address, tx, pool, collection, name) is clickable and leads to the right app by its canonical link (02 §8). Every token page has an "Open in: Pump · Terminal · Screener · Swap · Scan" row.
- **App label in the memo.** Every app writes the tag `degen:app=<id>` into the transaction memo (02 §1.6). The indexer parses it for analytics and quests.

---

## §8. Glossary

| Term | Meaning |
|---|---|
| **TA** (Token Address) | The token address, an analog of CA/mint: a 32-byte bech32 `maw1…` (01 §2.3). Traders copy and paste it |
| denom | The coin name in x/bank: `udegen`, `t/{TA}`, `amm/{poolId}`, `ibc/{hash}` |
| udegen / DEGEN | The base unit and the display coin (1 DEGEN = 10^6 udegen) |
| curve | A token's bonding curve in x/launchpad |
| graduation | The moment the curve sells out: liquidity moves into an x/amm pool automatically, and the LP is burned |
| progress | The share of the curve's tokens sold, in bps |
| pool / LP | A constant-product x/amm pool and its shares (`amm/{id}`) |
| Pulse | The terminal's three live columns: New / Final Stretch / Migrated |
| maker | A unique trader address within a window |
| dev / creator | The token creator |
| sniper | Bought within the first N blocks after creation (excluding the creator) |
| bundle | Several buys in one block from wallets funded by the same source |
| first funder | The address that sent a wallet its first incoming transfer (for anti-sybil and insider detection) |
| trading wallet | The terminal's hot key in the browser (P13) |
| attester | A bridge operator who confirms deposits and withdrawals (P14) |
| ADR-036 | The Cosmos standard for signing arbitrary messages (sign-in without a transaction) |
| gentx / genesis | The transaction that creates a validator in genesis / the initial network state |
| seed / sentry | A node for peer discovery / a public shield node in front of a validator |
| state sync | Fast sync of a new node from a snapshot |
| Cosmovisor | A wrapper process that switches the binary automatically on a network upgrade |
| SIM | A badge for synthetic data (USD estimates and the like) |

---

## §9. Shared quality rules (for every block)

1. Fully working code: no TODOs, stubs, lorem ipsum or dead buttons.
2. Everything in the repository is in English: UI text, code, comments, docs (README, SETUP.md, runbooks), DECISIONS, roadmap, commit messages and PR texts.
3. The block delivery kit: code, tests, `README.md` (what it is, how to run it, env, routes), `SETUP.md` (if manual setup is needed), `.env.example` with empty values, updated `04-roadmap.md` and `DECISIONS.md`, and a "what to check by hand" list.
4. Anything not checked against a live network or service is marked `UNVERIFIED`.
5. Money is only integers in base units (`sdk.Int` / `BigInt`). Float is forbidden in any amount calculation.
6. User text is untrusted (token names and descriptions, comments, NFT metadata, name records): we escape it, strip control, bidi and zero-width characters, and never use `dangerouslySetInnerHTML`.
7. Performance: 60 fps; long lists are virtualized; WS updates are batched every 100–250 ms.
8. Mobile layout is mandatory; traffic comes from X's in-app browser (a bottom tab bar, bottom sheets, tap targets of 44px and up).
