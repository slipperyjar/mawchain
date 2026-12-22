# @degen/screener — MAW Screener

Block **P12**. A public token screener for the MAW Chain testnet: dense live tables, a token page with everything
needed to decide, embeddable charts for project sites and a public API page for bots. No sign-in to browse; a wallet
is only needed for the watchlist sync, token profile edits and boosts. Testnet: tokens have no value.

Port `APP_PORTS.screener` (3004), app icon `radar`. The public name in titles, captions and notifications comes
from `BRAND.short` in `chain.json`. Data comes from the indexer API (P06) through `@degen/sdk` and
`@degen/react`; UI only from `@degen/ui`. Transactions carry the memo `degen:app=screener;v=1`.

## Run

```bash
pnpm dev:stack                              # degend + postgres + redis + indexer + api (localnet)
pnpm dev --filter @degen/screener           # http://localhost:3004 against localnet
pnpm --filter @degen/screener build         # production build → dist/ (testnet endpoints)
pnpm --filter @degen/screener build:local   # production build against localnet (vite mode development)
pnpm --filter @degen/screener preview       # serve dist/ on 3004, /embed/* rewritten like Netlify
```

The network comes from the Vite mode through `@degen/config` (`development` → local, `production` → testnet,
`--mode devnet` → devnet). The app reads no other runtime env and has no secrets.

**Signing in on localnet:** open the app at `http://127.0.0.1:3004`, not `localhost`. The local API is
`http://127.0.0.1:8080` (`chain.json`), and its `SameSite=Lax` session cookie is not sent from a `localhost` page
(a different site), so a sign-in there does not stick. Browsing works on either host.

| Script      | What                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------- |
| `test`      | Vitest unit tests (jsdom)                                                                 |
| `e2e`       | Playwright on localnet; starts the dev server on 127.0.0.1:3004 unless one is running     |
| `typecheck` | `tsc --noEmit` over app, functions, tests, e2e and scripts                                |
| `perf:seed` | local only: seeds N tokens into the indexer DB and streams `token:{ta}` updates via Redis |
| `perf:fps`  | Chromium FPS probe of the table (idle and scrolling) while `perf:seed` streams            |

## Routes

| Route         | Contents                                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `/`           | Main table (trending window m5/h1/h6/h24, sort on any column, filter sheet, presets), 24 h network stats, Top boosted strip      |
| `/new`        | New pairs by creation time; `tokens:new` prepends live                                                                           |
| `/gainers`    | Top gainers and losers over the window                                                                                           |
| `/graduated`  | Recent moves from the curve into pools                                                                                           |
| `/watchlist`  | Local watchlist, synced through `/v1/me/watchlist` after sign-in                                                                 |
| `/t/:ta`      | Token page: header with profile banner and links, metrics, chart, tabs, risk, alerts, boost, share and embed                     |
| `/embed/:ta`  | Separate entry: mini header and chart, `?tf&mode&theme` (`dark` or `light`), caption "via <brand> Screener", `frame-ancestors *` |
| `/api`        | Public API docs: base URLs, OpenAPI link, limits, endpoint groups with `curl` examples, WS channels                              |
| `/og/:ta.png` | Netlify Function: 1200×630 OG image (satori) of the token                                                                        |

Sort, window and filters live in the URL (`?w=h1&sort=volume:desc&liqMin=…`), so a filtered table is shareable;
the last used filters and named presets are kept in localStorage (`degen:screener:*`).

### Token page

- Metrics for a picked window: price, liquidity, mcap, holders, changes over 4 windows, txns buy/sell bar, volume
  buy/sell (`TokenStats.volumeBuyQuote`), makers buyers/sellers (`buyers`, `sellers`).
- `CandleChart` in price or mcap mode, every timeframe, live candles over WS.
- Tabs: Transactions (buys/sells, min DEGEN, maker filter: click a maker or paste a `maw1…` or emoji address;
  the filter chip shows both spellings), Top traders, Holders (top 100), Pools (after graduation), Info (the
  creator with the emoji spelling under the address).
- `RiskPanel` with a tooltip per flag and a link to the Docs page `products/screener#risk-flags`.
- Trade → Terminal; Buy → Pump while on the curve, Swap after graduation.
- Price alerts: price or mcap crossing a level, stored in localStorage, fired through the Notification API and a
  toast. They only run while a screener tab is open, and the panel says so.
- Token profile (creator or `metadata_admin`, after ADR-036 sign-in): a 1500×500 banner and up to 6 https links.
  Anyone signed in can report a token.
- Boost: `MsgFundCommunityPool` with the memo `degen:app=screener;v=1;boost=<ta>`. Boosted tokens get a `BOOSTED`
  badge and a place in the Top boosted strip; boosts never change trending, and the dialog says so.

### Embed

```html
<iframe
  src="https://screener.degen.example/embed/<ta>?tf=15m&mode=mcap&theme=dark"
  width="600"
  height="360"
  style="border:0"
  loading="lazy"
  title="MAW Screener chart"
></iframe>
```

The token page's Share → Embed dialog builds this snippet with a live preview. `theme=dark` draws the ink look and
`theme=light` the glass look (03 §2); an inline script in `embed.html` applies it before first paint, and the plot
takes the measured height between the header and the footer, so the time axis never runs under the caption. The embed is its own Vite entry
(`embed.html`): it loads the shared UI chunk and the chart, not the app, the wallet stack or CosmJS (≈1.8 KB entry +
≈220 KB gzip shared chunks, CSS 13 KB gzip). Netlify serves it with `Content-Security-Policy: frame-ancestors *`;
every other page sends `frame-ancestors 'none'`.

## Look

MAW design from `@degen/ui` (03): glass cards, pill controls and Geist on the **ink** theme by default, because the
tables are read for a long time; the sun and moon button in the top bar switches to the light **glass** look. The
choice lives in `localStorage` (`degen:screener:theme`) and an inline script in `index.html` applies it before first
paint, together with the browser theme colour.

## Performance

The main table is a virtualized `DataTable` (TanStack Virtual). Only the rows on screen subscribe to
`token:{ta}` (at most 150 per socket); updates are buffered and flushed every 250 ms; rows with a trade flash
up/down; rows glide to a new position in 180 ms when the order changes (off with reduced motion). Rows are
memoized: a flush re-renders only the rows whose stats changed, and the merge keeps unchanged row objects.

Measured on 2026-12-09 with `perf:seed` (500 tokens, 200 `token:{ta}` updates per second across them) and
`perf:fps` (rAF frame deltas over 10 s, headless Chromium, production build `build:local` + `preview`):

| Setup                                       | View  | Idle with live updates  | Scrolling with live updates |
| ------------------------------------------- | ----- | ----------------------- | --------------------------- |
| Desktop 1440×900, no throttling             | table | 60.0 fps, 0 long frames | 59.9 fps, 1 long frame      |
| Phone 390×844, 4× CPU slowdown              | cards | 56.0 fps                | 57.5 fps                    |
| Phone 390×844, 4× CPU slowdown              | table | 54.3 fps                | 54.8 fps                    |
| Before the row memo and flash fixes (phone) | cards | 27.2 fps                | 26.3 fps                    |

What fixed the phone numbers: memoized table rows (only changed rows re-render), an identity-preserving merge of live
stats, the row flash as a composited opacity overlay instead of a `background-color` animation, and a stepped glow
on the live insignia dot (an SVG child cannot be composited, so a smooth filter animation repainted and re-layered
the whole page on every frame). Headless Chromium with CPU throttling is an approximation of a phone: a manual
DevTools Performance recording on a real device is in "What to check by hand".

```bash
DEGEN_ENV=local pnpm --filter @degen/screener perf:seed -- --count 500 --rate 200 --seconds 150   # terminal 1
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium pnpm --filter @degen/screener perf:fps -- --rows 500 --seconds 10 [--mobile --cpu 4 --view table]
DEGEN_ENV=local pnpm --filter @degen/screener perf:seed -- --clean                                 # remove the perf tokens
```

`perf:seed` refuses to run unless `DEGEN_ENV` is unset or `local`, and writes only rows whose creator is its own marker address,
so `--clean` removes exactly what it added.

Bundle: the main entry is ≈2.0 MB raw / ≈357 KB gzip, mostly CosmJS and the protobuf registry pulled in by the
`@degen/react` wallet client (P05); the token page, list pages and `/api` load lazily.

## Tests

- Unit (`test/`): filters and sort ↔ URL, presets, small-price formatting, alerts (crossing, re-arm, cap), embed URL
  and theme, OG/meta builders (escaping), profile link checks and edit rights, boost amounts, movers, routing, live merge.
- E2E (`e2e/`, localnet): creates a curve coin with a dev buy as the TEST ONLY account ALICE, then checks that the
  new-pairs table fills, a row opens the token page, an emoji address typed as the maker filters the
  transactions, the embed renders inside a third-party iframe, the creator
  edits the profile, and another address (BOB) sees no edit control and gets 403 from the API. The wallet in the
  browser is a TEST ONLY `window.degen` provider that signs sign-in messages in Node (keys never enter the page).
- API (`services/api/test/integration/screener.test.ts`): trending windows and sorts, `/stats/market`, and boosts
  fill the Top boosted row without moving trending.

```bash
pnpm --filter @degen/screener test
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium pnpm --filter @degen/screener e2e   # needs the localnet stack
```

## Deploy

Netlify site with base directory `apps/screener`: see [`SETUP.md`](SETUP.md). Functions: `netlify/functions/og.ts`
(OG PNG) and `netlify/edge-functions/token-meta.ts` (title, description, OpenGraph and Twitter tags on `/t/*`).

## UNVERIFIED

- The OG function and the meta edge function on Netlify itself (the OG function was checked locally through an
  esbuild bundle like Netlify's, with `@resvg/resvg-js` external; the edge function's HTML rewrite is unit-tested).
- The `frame-ancestors` headers on Netlify.
- 60 fps on a real phone (only headless Chromium with 4× CPU throttling was measured).
- Emoji glyphs of maker and creator addresses on real iOS, Android and Windows devices (headless Chromium only).
- Notifications in the X in-app browser (the Notification API is often missing there; the panel then says alerts
  can only show in the open tab).
