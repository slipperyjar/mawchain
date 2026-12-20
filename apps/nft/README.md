# @degen/nft — Degen Market

NFT launchpad and marketplace on `x/nftlaunch` and `x/nftmarket` (block **P15**). Creators launch a
collection with a 5-step wizard (art upload or their own base URI, mint phases with allowlists,
reveal now or later), collectors mint on drop pages with chain-synced timers, then trade: list in
bulk, buy, sweep up to 20 items in one atomic transaction, make item and collection offers.

Everything network-specific (brand, chain id, denom, ports, domains) comes from `@degen/config`;
live module parameters (mint fee, market fee) are read from the chain at runtime. The app talks to
the API and the chain only through `@degen/sdk` and `@degen/react`.

## Run

```bash
pnpm i
pnpm dev:stack                          # localnet: degend + postgres + redis + indexer + api
pnpm dev --filter @degen/nft            # http://127.0.0.1:3007 (APP_PORTS.nft)
pnpm --filter @degen/nft dev:devnet     # same app against devnet
pnpm --filter @degen/nft build          # testnet build (mode `production` = testnet)
pnpm --filter @degen/nft build:devnet
```

Open the app at **`http://127.0.0.1:3007`**, not `localhost`: the local API sets its session cookie
on `127.0.0.1:8080` with `SameSite=Lax`, so a page on `localhost` is cross-site and uploads in the
wizard answer `401`. See `SETUP.md` for local media.

## Tests

```bash
pnpm --filter @degen/nft test           # vitest
pnpm --filter @degen/nft typecheck
# E2E on a running localnet (pnpm dev:stack); the Market dev server is started if it is not running
PW_CHROMIUM_PATH=/path/to/chromium pnpm --filter @degen/nft e2e
```

- `test/filters.test.ts`: trait filters, sorts, price range and tabs round-trip through the URL.
- `test/fees.test.ts`: "You receive" (royalty floor, market fee ceil, as the chain does), sweep and
  mint totals, offer escrow.
- `test/allowlist.test.ts`: allowlist CSV parsing (maw1 in any case or emoji addresses, stored
  canonical), roots and proofs against `packages/config/vectors/merkle.json`, the mint-page
  allowlist check.
- `test/accounts.test.ts`: emoji addresses (02 §8.1): the `/u/<emoji>` redirect target, the emoji
  form of an account, admin-mint recipient lists (lines, commas, spaces, duplicates, junk).
- `test/cart.test.ts`: cart rebuild against the chain (sold, cancelled, repriced, expired, own
  listings), the 20-item cap, sweep fill.
- `test/phases.test.ts`: phase status by chain time (start inclusive, end exclusive), active phase,
  countdowns, per-wallet limits, wizard phase validation.
- `test/traits.test.ts`: traits from file names and CSV, zip and art ordering.
- `test/misc.test.ts`: safe image URLs, imitation warning, histogram bins, tx events, chain clock,
  royalty input, reveal URIs, listing expiry, phases sent to the chain.
- `test/components.test.tsx`, `test/session.test.tsx`: item card and cart toggle, unrevealed art,
  mint progress; one sign-in for a whole deploy.
- `e2e/market.spec.ts`: the creator launches a 20-item drop (allowlist phase for one wallet, then a
  public phase, reveal later) → the allowlisted wallet mints 2 while another wallet is refused →
  public mint of 5 → reveal (names and traits from the art) → bulk list of 5 in one tx → a sweep of 3
  → a collection offer → acceptance from a listed item → the creator withdraws proceeds. Wallets are
  a Keplr stand-in signing with the localnet test keys from
  `chain/scripts/genesis/test-mnemonics.env` (override with `E2E_MNEMONICS_FILE`). The run waits
  for two phase starts (minute granularity), so it takes about 5 minutes.

## Environment

The app has no secrets and no app-specific variables: the network follows the Vite mode
(`vite` = local, `--mode devnet`, a plain `vite build` = testnet). `.env.example` lists the
test-only variables of the E2E run.

| Variable             | Used by    | Meaning                                                       |
| -------------------- | ---------- | ------------------------------------------------------------- |
| `PW_CHROMIUM_PATH`   | Playwright | Chromium binary for E2E (empty = Playwright's own browser)    |
| `E2E_MNEMONICS_FILE` | Playwright | localnet test mnemonics file (default: the genesis test keys) |

## Routes

| Route                        | Page                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| `/`                          | Explore: Trending (`?w=h1`, 24h default, `?w=d7`), Live drops, Upcoming, New collections   |
| `/c/:addr`                   | Collection: header and stats; tabs Items / Activity / Analytics / Offers / Mint            |
| `/c/:addr?traits=…&listed=1` | Items with trait filters, Listed only, price range, sort and view in the URL               |
| `/c/:addr/:id`               | Item: art, owner, traits with rarity %, rank, Buy, offers, history, more from collection   |
| `/drops/:addr`               | Mint page: phases with chain-synced timers, allowlist check with proof, Mint × N           |
| `/drops/:addr?deployed=1`    | Same, right after a launch: the "Launched" seal and the drop link                          |
| `/create`                    | Launch wizard: Collection, Assets, Phases, Reveal, Launch                                  |
| `/u/:addr`                   | Profile: Owned (bulk list), Listed (cancel all), Offers made / received, Activity, Created |
| `/u/:emoji`                  | An emoji address (02 §8.1) opens the same profile under its canonical `maw1…` URL          |
| `/cart`                      | Sweep cart as a page (elsewhere it opens as a sheet from the cart bar)                     |

## How it works

- **Look**: MAW (03 §11) from `@degen/ui`: a fluted-glass hero with the featured drop inside the
  ripple, glass tiles and item cards, pill labels (`#12`, `Rank 3 / 1000`, `Live`), section heads
  with an eyebrow, and calm copy. Market-only pieces live in `src/app.css` (`nft-*` classes, kit
  tokens only). Pages use `.nft-page`, a one-column frame that never grows past a phone screen.
- **Emoji addresses** (02 §8.1): the profile shows the `maw1…` address with its emoji form, account
  links show both in their tooltip, and every address field takes either spelling: the royalty
  recipient (with the resolved `maw1…` under an emoji value), admin-mint recipients and allowlist
  CSVs. The chain, URLs and allowlist roots always get the canonical `maw1…`.

- **Chain time**: phase states, timers and the active phase use the chain's latest block time (the
  clock offset from `/v1/status`), not the device clock, so a wrong phone clock cannot show a phase
  as live early.
- **Mint**: the allowlist of the active phase is found by its root (`GET /v1/nft/allowlists/:root`)
  or loaded from a JSON file; the app checks the root against the chain before building the proof
  with the SDK merkle helpers. `MsgMint{quantity}` carries the proof; the toast names the minted
  items from the tx events.
- **Wizard**: art is uploaded image by image to `POST /v1/media` (kind `nft`, SVG rasterized in the
  browser first), then `POST /v1/media/collection` writes the metadata folder, the placeholder and
  the allowlists; `MsgCreateCollection` follows with memo `degen:app=nft;v=1`. Uploads are cached
  per file, so a retry after an error resumes where it stopped. With "Reveal later" the art folder
  URI is kept in this browser and fills the creator panel's Reveal field.
- **Buying**: the cart re-reads every listing from the chain before signing; if anything changed it
  shows the rebuilt cart and asks again, otherwise one `MsgBuy` carries up to 20 listing ids and
  `max_total` = the shown total, so the sweep is all or nothing.
- **Listing**: several `MsgList` in one tx; hints (floor, last sale, best offer), a warning more than
  30% under the floor, "You receive" after royalty (floor) and market fee (ceil).
- **Offers**: the escrow is stated before signing; accepting an offer with a listed item warns that
  the listing is removed.
- **Untrusted media**: names, descriptions and traits are plain text with control, bidi and
  zero-width characters stripped; images load only from `https` (plus loopback on localnet),
  never `data:` or SVG. Collections whose name reads like a verified one get a "Possible imitation"
  warning.
- **Honesty**: TESTNET strip, prices in DEGEN, USD only with the SIM badge, footer
  "Testnet. Not financial advice."
- Every transaction carries the memo `degen:app=nft;v=1`.
