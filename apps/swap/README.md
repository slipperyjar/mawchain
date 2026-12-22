# @degen/swap — MAW Swap

Swap any token on the network and manage liquidity (block **P10**). The internal code name stays
`degen`; the public name comes from `brand` in `chain.json`. The SDK router picks the venue
itself: the bonding curve while a coin is on it, otherwise the best x/amm route (up to 3 hops,
through DEGEN). Pools, positions and pool creation live here too.

Local port: `APP_PORTS.swap` = **3002** (`docs/knowledge/00-overview.md` §6).

## Look

MAW design system (03): every page opens with a mono eyebrow, a display title and one lead line
over the cyan field. The swap card is a glass card with two white wells (You pay / You receive):
a pill token button (ink "Select token" when empty), a large Geist Mono amount, an ink flip button
on the seam. Pools keep the dense table; the pool page puts the reserves first, then the
liquidity forms (they stick on the right from 1024 px), then the chart and trades. Create pool
uses the same wells as the swap card. Mobile first: one column at 390 px, the chart behind a tab.

## Run

```bash
pnpm i
pnpm dev:stack                         # localnet: degend + postgres + redis + indexer + api
pnpm --filter @degen/swap dev          # http://localhost:3002 (development mode = localnet)
pnpm --filter @degen/swap build        # production mode = testnet; `vite build --mode devnet` for devnet
```

The app reads no runtime env: network endpoints come from `@degen/config` by Vite mode, and there
are no secrets. `.env.example` lists the variables of the e2e run only.

## Routes

| Route        | What                                                                                                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`          | Swap card (from / to, amount, flip, balance and MAX, settings, quote preview) and, on desktop, the pair chart and latest trades (a tab on mobile). Deep link `/?in={denom}&out={denom}&amount={display}` (02 §8) |
| `/pools`     | Pools table: pair, fee, TVL, 24h volume, 24h fees, APR, source (`GRADUATED`); sorted by the indexer (TVL, volume, new)                                                                                           |
| `/pool/:id`  | Reserves, price, pool candles, pool trades, your position (with an estimate of earned fees), Add / Remove liquidity, Scan link                                                                                   |
| `/positions` | Every `amm/{id}` LP balance of the wallet: share, withdrawable, value in DEGEN, fees (estimate)                                                                                                                  |
| `/create`    | New pool: two tokens, first deposit (sets the price), fee tier from x/amm params, creation fee, first-provider and `MINIMUM_LIQUIDITY` note                                                                      |

## How it works

- **Quote**: `useQuote` (250 ms debounce, refetch every 10 s, plus a throttled refresh on
  `trades:{ta}` and `pool:{id}` of the route). Preview: route, rate, expected and min out (or max
  in), price impact (above 3 % `--wait`, above 10 % `--down` plus a confirmation checkbox), curve or
  pool and protocol fees, network fee.
- **Before signing** every venue of the quote is read again straight from the chain
  (`client.getPool` / `client.getCurve`) and recomputed with the SDK math (bit-exact with Go). If
  the fresh result breaks the min out / max in already in the msgs, the button turns into
  "Price updated — review".
- **Graduation while the page is open** (the token's curve completes over WS, or a tx fails with
  `ErrCurveComplete`): the quote refetches through the pool and a toast says
  "Coin graduated — now trading on pool #id".
- **Settings**: slippage 0.5 / 1 / 3 % or custom (warning above 5 %, max 50 %), exact in / exact out;
  saved in localStorage (`degen:swap:settings`, sanitized on load).
- **Token picker**: search by symbol, name or TA (`/v1/search`), a pasted TA or denom resolves
  directly (hidden tokens only this way, with a warning), sections Your tokens / Verified /
  Trending. **Spoof check**: an unverified token whose symbol folds (case, separators, Cyrillic and
  Greek look-alikes, zero for O, invisible characters) to a verified token's symbol shows
  "Not the verified {SYMBOL}". A pasted wallet address (`maw1…` or its emoji spelling, 02 §8.1)
  is answered as a wallet ("That is a wallet address, not a token") with both spellings shown; a
  mistyped emoji address says so instead of searching.
- **Emoji addresses**: Positions shows the connected wallet as its name or `maw1…` next to the
  short emoji spelling with its own copy button. Links and transactions keep `maw1…`.
- **Amounts follow the token**: when a flip, a new token or a link leaves more fraction digits than
  the typed side's token has, the amount is cut to fit (toward zero) instead of showing a number
  the form cannot use.
- **Liquidity**: typing one side fills the other at the pool price (rounded up so the typed side
  binds), the share preview is `math.amm.addLiquidityShares`, `min_shares` / `min_a` / `min_b` carry
  the slippage; a warning when the pool price is more than 3 % off the indexer's market price.
- **Fee estimate**: growth of the per-share invariant `sqrt(r0 * r1) / S` since your deposits
  (from `add_liquidity` activity); price moves are not counted, LP received by transfer makes it low.
- Every tx carries the memo `degen:app=swap;v=1` (the provider's `appId`). Amounts are integer base
  units (`BigInt`) end to end; display strings come from `@degen/ui` formatters.

## Tests

```bash
pnpm --filter @degen/swap test         # vitest: button states, spoofing, deep links, liquidity math, re-check, settings
pnpm --filter @degen/swap typecheck
DEGEN_E2E=1 pnpm --filter @degen/swap e2e   # Playwright on the running localnet (pnpm dev:stack first)
```

The e2e signs with a TEST ONLY `window.degen` provider: the page calls back into Node, which
signs with the genesis test mnemonics (`chain/scripts/genesis/test-mnemonics.env`) through the SDK.
Scenarios: DEGEN → coin on its curve; graduation while the page is open, then a pool swap;
coin → coin through DEGEN (two hops); add and remove liquidity; pool creation (and the refusal of
a coin still on its curve). Each swap checks that the balance change equals the quoted amount to
the base unit. If the installed Playwright browser does not match `@playwright/test`, point
`PW_CHROMIUM_PATH` at a Chromium binary.

## What to check by hand

1. Open `/?in=udegen&out=t/<TA>&amount=5` from another app (Pump, Scan): the form opens filled.
2. Connect the Degen Wallet extension (P08) or Keplr; swap; the toast links to Scan; balances update.
3. Raise slippage above 5 %: the warning shows; reload: the setting survives.
4. Type an amount that moves the price more than 10 %: the swap stays disabled until the checkbox.
5. Keep a coin's swap open while someone buys out its curve: the graduation toast, then the route
   reads `pool #id`.
6. On a phone (in-app browser of X): no horizontal scroll on `/`, `/pools`, `/pool/:id`,
   `/positions`, `/create`; the Chart tab works.
7. Paste a TA whose symbol imitates a verified token (for example with a Cyrillic letter): the
   red "Not the verified …" warning shows.
8. Pool page: Scan link opens `scan/pool/{id}`; Positions shows the LP after an add.
9. At 390 px: no horizontal scroll on any page; the pool page shows Reserves, then Liquidity, then
   the chart; the Liquidity inputs stay inside their card at every width.
10. Positions with a connected wallet: the emoji spelling under the title copies the same address
    the wallet's Receive screen shows (UNVERIFIED on real iOS, Android and Windows devices).
11. Paste a `maw1…` or emoji address into the token search: the "wallet address, not a token"
    note shows instead of a search.
