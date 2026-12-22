# @degen/trade — MAW Terminal

Trading terminal for memecoins (block **P13**): Pulse with three live columns, one-click trades
from trading wallets that live in this browser, positions and PnL in real time, a portfolio with a
value chart, wallet tracking, alerts and hotkeys.

Everything network-specific (brand, chain id, denom, ports, domains) comes from `@degen/config`; live
module parameters (curve, fees, pools) are read from the chain at runtime. Every transaction carries
the memo `degen:app=trade;v=1`.

## Run

```bash
pnpm i
pnpm dev:stack                          # localnet: degend + postgres + redis + indexer + api
pnpm dev --filter @degen/trade          # http://127.0.0.1:3005 (APP_PORTS.trade)
pnpm --filter @degen/trade dev:devnet   # same app against devnet
pnpm --filter @degen/trade build        # testnet build (mode `production` = testnet)
pnpm --filter @degen/trade build:devnet
```

Open the app at **`http://127.0.0.1:3005`**, not `localhost`: the local API sets its session cookie
on `127.0.0.1:8080` with `SameSite=Lax`, so a page on `localhost` cannot keep the sign-in that syncs
settings. Trading itself needs no sign-in. No manual server setup is needed (no `SETUP.md`).

## Tests

```bash
pnpm --filter @degen/trade test         # vitest, 69 tests
pnpm --filter @degen/trade typecheck
# E2E on a running localnet (pnpm dev:stack); the dev server is started if it is not running
PW_CHROMIUM_PATH=/path/to/chromium pnpm --filter @degen/trade e2e
# Pulse load test: 200+ cards, 20 trades/s, frame rate of a production build
PW_CHROMIUM_PATH=/path/to/chromium pnpm --filter @degen/trade perf:pulse
```

- `test/vault.test.ts`: create, unlock, wrong and weak passwords, the 5-wallet cap, import
  (duplicate, bad key), export only with the password, labels cleaned of bidi and zero-width
  characters, remove, erase; the store never holds a plaintext key.
- `test/wallets.test.ts`: session unlock and lock, auto-lock after N minutes, multi-wallet selection.
- `test/position.test.ts`: positions folded from trades against the indexer's own `calc.ts`
  (5 pseudo-random fixtures, to the base unit), pending trades, reconcile to the chain balance, PnL %.
- `test/engine.test.ts`: a multi-wallet buy splits into parallel legs that sum to the amount, a wallet
  that cannot pay is skipped, sells read the balance from chain when the cache has none, a refused tx
  rolls the optimistic trade back, "Sell initials" only while the position is worth more than it cost,
  latency marks per stage.
- `test/fast-source.test.ts`: a live token quotes with no network call, warm-up runs once, stale
  snapshots are re-read unless their channel is live, params refresh in the background, graduated
  tokens route through their pool, a curve or pool is re-read once after our own fill.
- `test/engine.test.ts` also covers sizing a sell on the chain balance when the cached balance
  predates our last fill, and not vetoing a buy on such a cache.
- `test/pulse-filters.test.ts`, `test/hotkeys-presets.test.ts`, `test/tracker-alerts.test.ts`,
  `test/latency-pending.test.ts`, `test/history-settings.test.ts`: filters and column order, hotkeys
  (never from a text field, no key repeat), presets and amount splits in BigInt, tracker import and
  export, alert rules, latency stats, optimistic trades, the portfolio value history, settings
  sanitizing.
- `e2e/terminal.spec.ts` (localnet): create a trading wallet and export its key → deposit from the
  main wallet → a new coin streams into Pulse and buys with one click → 5 fast buys (no sequence
  mismatch) → sell 50 % → two other accounts graduate the coin → sell 100 % through the pool →
  withdraw to the main wallet. Every request URL, request body and WebSocket frame of the tab is
  recorded and checked for the private key (hex and base64). The main wallet is a Keplr stand-in
  signing with the localnet test keys from `chain/scripts/genesis/test-mnemonics.env`.

## Environment

The app has no secrets and no app variables: the network follows the Vite mode (`vite` = local,
`--mode devnet`, a plain `vite build` = testnet). `.env.example` lists the test-only variables.

| Variable             | Used by         | Meaning                                                        |
| -------------------- | --------------- | -------------------------------------------------------------- |
| `PW_CHROMIUM_PATH`   | E2E, perf:pulse | Chromium binary (empty = Playwright's own browser)             |
| `E2E_MNEMONICS_FILE` | E2E             | localnet test mnemonics file (default: the genesis test keys)  |
| `PERF_SECONDS`       | perf:pulse      | measurement length (default 15)                                |
| `PERF_URL`           | perf:pulse      | measure a running terminal instead of a fresh production build |

## Routes

| Route        | Page                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------- |
| `/`          | redirects to `/pulse`                                                                        |
| `/pulse`     | New Pairs, Final Stretch, Migrated: live columns, filters and a quick-buy amount per column  |
| `/t/:ta`     | Token: chart with your trades, avg entry, trade panel, position, risk line, trades/holders/… |
| `/portfolio` | Per trading wallet and total: value, cash, PnL, value chart 24 h / 7 d, positions, history   |
| `/tracker`   | Tracked wallets (labels, colours, JSON import/export) and their live trades with Copy buy    |
| `?debug=1`   | Latency overlay (kept for the tab session; `?debug=0` turns it off)                          |

## Look

MAW design from `@degen/ui` (03): glass panels on the **ink** theme by default, because the terminal is
read for hours; Settings → General → Theme switches to the light **glass** look. The choice lives in
`localStorage` (`degen:trade:prefs`) and an inline script in `index.html` applies it before first
paint, together with the browser theme colour. Addresses show the `maw1…` form with the 22-emoji
spelling next to it (02 §8.1): the tracker accepts either spelling or a name and shows the resolved
`maw1…` under an emoji input; the trading wallet list shows each wallet's emoji spelling.

## How it works

### Trading wallets (keys stay in this browser)

- A trading wallet is a random secp256k1 key, encrypted with the terminal password through
  `@degen/sdk/crypto` (AES-256-GCM, PBKDF2-SHA256 600 000 iterations) and stored in IndexedDB
  (`degen-trade`). Up to 5 labeled wallets share one password; each has its own envelope.
- Unlock is per tab session; the decrypted keys live only in memory and are dropped on lock, on
  auto-lock after N minutes without activity (default 15, set in the wallet dialog) and on reload.
- Deposit is a `MsgSend` from the main wallet (Degen Wallet, Keplr, Leap), which asks for approval;
  Withdraw sends DEGEN or a token back to the main address; Export shows the key only after the
  password and an explicit warning, for 60 s; Import takes a 64-hex key. A forgotten password can only
  erase the vault (typed `ERASE`).
- Every trade panel and the wallet dialog say: "Hot wallet in this browser. Keep only what you
  trade."
- The ADR-036 session of the **main** address (02 §6) only syncs settings, tracked wallets and the
  watchlist through `/v1/me/*`. Keys and passwords are never sent anywhere; the E2E proves it on every
  request and WebSocket frame.

### One-click trades

- A click goes straight to a signed broadcast: the quote is pure math on the warm router source
  (`FastRouterSource`: curve and pool state from the live stream the page already listens to, router
  params cached), gas comes from the SDK gas cache, the sequence is local. Hovering a buy button warms
  a cold token. Min out is still enforced on chain with the trader's slippage (curve 10 %, pool 3 %
  by default).
- Multi-wallet: a buy splits the amount across the checked wallets (BigInt, the remainder to the first
  ones), a sell runs on each; each wallet signs its own transaction in parallel with its own sequence.
- Optimistic UI: the trade shows in the feed and the position as pending at once; the indexer's trade
  with the same tx hash (`trades:wallet:{addr}`) replaces it, a refusal rolls it back with a plain
  message.
- Positions are folded in the browser from the wallet's indexer trades with the same algorithm as the
  indexer (average cost, realized PnL), plus pending trades, and reconciled to the chain balance when
  nothing is pending. Value and unrealized PnL use the live price.

### Pulse

- Three columns over `GET /pulse` + WS `pulse:{col}`; on mobile, three tabs with swipe. Cards show
  age, mcap, volume, txns, holders, top-10 %, creator %, snipers, curve progress, socials, and the
  DEV SOLD / BUNDLED / BOOSTED tags.
- Filters per column (age, mcap, volume, holders, top-10 %, creator %, snipers, socials, keywords,
  image only) and the quick-buy amount are saved to `/v1/me/settings/terminal` with a session, locally
  without one. Hovering a column pauses its order and counts what arrives ("{n} new").
- Lists are virtualized; the socket batches messages every 100 ms; cards flash on trades.

### Portfolio, tracker, alerts

- The value chart (24 h, 7 d) is rebuilt from indexer data in a Web Worker: current balances walked
  back through the wallet's activity and fees, valued with the token candles.
- Tracker: up to 100 wallets with labels and the tracker palette (`--tag-1..8`), live feed over
  `trades:wallet:{addr}`, "Copy buy {preset}", JSON import/export; tracked trades also mark the chart.
- Alerts: a watchlist token migrates, a tracked wallet buys (minimum amount), a price or mcap level
  (up to 20), a position moves ±X %. Toast plus a browser notification when allowed; sound only with
  the sound switch on. Alerts run while a terminal tab is open.

### Hotkeys

Off until enabled in Settings: `B` buy with the selected preset, `1–4` select a preset, `S` sell 50 %,
`Shift+S` sell 100 %, `/` search, `P` Pulse, `Esc` close, `?` the list. Keys typed into a field never
trade, and holding a key down never repeats a trade.

## Latency

Budget (P13 §5): click → sent ≤ 150 ms, sent → included in about 1–2 blocks, included → position
≤ 1 s. Measured by the E2E on the localnet (single node, ~1 s blocks, Chromium headless, 8 trades,
2026-12-14):

| Stage                                    | p50    | p95    | Budget     |
| ---------------------------------------- | ------ | ------ | ---------- |
| click → sent (signed tx broadcast)       | 70 ms  | 119 ms | ≤ 150 ms   |
| sent → included                          | 1 blk  | 2 blk  | ~1–2 blk   |
| sent → included (time)                   | 585 ms | 993 ms | —          |
| included → indexer trade in the position | 0 ms   | 0 ms   | ≤ 1 000 ms |

"0 ms" means the indexer's trade reached the tab before the SDK's inclusion poll did. The numbers on
devnet and testnet (real network latency, more validators, a remote API) are **UNVERIFIED**: open the
terminal with `?debug=1`, make 10 trades and read the overlay.

## Pulse load

`perf:pulse` on a production build, Chromium headless at 1440×900, 15 s (2026-12-14): **210 cards**
(100 New Pairs, 50 Final Stretch, 60 Migrated), **19.9 trades/s** on the cards plus a new token every
second, **60 fps**, frame time p50/p95/p99 16.7/16.7/16.8 ms, no long tasks. The data comes from the
SDK mock indexer (**MOCK**); 60 fps on a real phone in the X in-app browser is **UNVERIFIED**.

## Not verified here

- Devnet/testnet latency and the X in-app browser on a real phone (no devices): **UNVERIFIED**.
- Emoji glyphs of tracked and trading wallet addresses on real iOS, Android and Windows devices
  (checked in headless Chromium only): **UNVERIFIED**.
- The main wallet with the real Degen Wallet extension, Keplr and Leap (the E2E uses a Keplr
  stand-in): **UNVERIFIED**.
- Browser notifications in the X in-app browser: **UNVERIFIED**.
