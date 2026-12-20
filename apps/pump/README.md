# @degen/pump — Degen Pump

Memecoin launchpad on the x/launchpad bonding curve (block **P11**). Deploy a coin with an image, a
name and a ticker in one transaction, trade it on the curve with live quotes, watch it graduate into
an x/amm pool, then keep trading it in Swap or the Terminal.

Everything network-specific (brand, chain id, denom, ports, domains, the TA suffix) comes from
`@degen/config`; live module parameters (curve, fees, dev buy cap, image schemes) are read from the
chain at runtime.

## Run

```bash
pnpm i
pnpm dev:stack                          # localnet: degend + postgres + redis + indexer + api
pnpm dev --filter @degen/pump           # http://127.0.0.1:3003 (APP_PORTS.pump)
pnpm --filter @degen/pump dev:devnet    # same app against devnet
pnpm --filter @degen/pump build         # testnet build (mode `production` = testnet)
pnpm --filter @degen/pump build:devnet
```

Open the app at **`http://127.0.0.1:3003`**, not `localhost`: the local API sets its session
cookie on `127.0.0.1:8080` with `SameSite=Lax`, so a page on `localhost` is cross-site and every
signed-in action (image upload, comments, profile edits) answers `401`. See `SETUP.md`.

## Tests

```bash
pnpm --filter @degen/pump test          # vitest: validation mirror, curve vectors, trade panel, worker, helpers
pnpm --filter @degen/pump typecheck
# E2E on a running localnet (pnpm dev:stack); the Pump dev server is started if it is not running
PW_CHROMIUM_PATH=/path/to/chromium pnpm --filter @degen/pump e2e
```

- `test/validate.test.ts`: the deploy form validation against the cases of
  `chain/x/token/types/validation_test.go` (names, tickers, metadata, URLs, unsafe runes).
- `test/curve.test.ts`: every step of `packages/config/vectors/launchpad.json` through the panel's
  quote path, the pre-sign re-check, the dev buy preview and its cap.
- `test/trade-panel.test.tsx`: connect / loading / quote / buy with the slippage floor, the on-chain
  re-check (graduated meanwhile, price moved), graduation gas, the graduated panel.
- `test/grind.worker.test.ts`: `grindSalt` through the real `@degen/sdk/ta/worker` finds the
  3-character suffix in under 2 s.
- `e2e/cycle.spec.ts`: deploy with a dev buy and an image → two other accounts buy, one sells →
  a buy to graduation switches both pages to Swap → the creator comments with an image → the creator
  claims creator fees. Wallets are a Keplr stand-in signing with the localnet test keys from
  `chain/scripts/genesis/test-mnemonics.env` (override with `E2E_MNEMONICS_FILE`).

## Environment

The app has no secrets and no app-specific variables: the network follows the Vite mode
(`vite` = local, `--mode devnet`, a plain `vite build` = testnet). `.env.example` lists the
test-only variables of the E2E run.

| Variable             | Used by    | Meaning                                                       |
| -------------------- | ---------- | ------------------------------------------------------------- |
| `PW_CHROMIUM_PATH`   | Playwright | Chromium binary for E2E (empty = Playwright's own browser)    |
| `E2E_MNEMONICS_FILE` | Playwright | localnet test mnemonics file (default: the genesis test keys) |

## Routes

| Route               | Page                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `/`                 | Board: King of the Trench, tabs Trending / New / About to graduate / Graduated, filters    |
| `/?tab=new`         | Board tab (`new`, `stretch`, `migrated`; Trending is the default)                          |
| `/create`           | Deploy form: image with 1:1 crop, name, ticker, description, socials, dev buy, vanity TA   |
| `/t/:ta`            | Coin page: chart, trade panel, curve progress, thread, trades, holders, info, creator fees |
| `/t/:ta?deployed=1` | Same, right after a deploy: DEPLOYED stamp and Share on X                                  |
| `/profile/:addr`    | Profile: created coins, held coins, replies; editing your own profile                      |

## How it works

- **Quotes** use `math.curve` of `@degen/sdk` (bit for bit with x/launchpad) on the live curve
  state (`token:{ta}` stats + the curve's fixed `initial_real_token`). Right before signing, the
  panel reads `curves/{ta}` from the chain again and refuses a trade that would fail
  (`ErrCurveComplete`, `min_out` not met), so no gas is spent on a known failure. A buy that
  finishes the curve is sent with the `graduation` gas hint.
- **Deploy**: a Web Worker grinds the salt for the vanity TA as soon as the form opens with a wallet;
  the form mirrors the chain validation (01 §6) and the live `x/token` params; the image is uploaded
  to `/v1/media` (ADR-036 session, sign-in from the form) before signing. An image is put on chain
  only when its URL scheme is allowed by `x/token` (`https`, `ipfs`); otherwise the coin deploys
  without an on-chain image and the form says so.
- **Board**: lists are virtualized; WS stats are batched every 250 ms; a card with a new trade flashes
  for 600 ms; new coins slide in at the top.
- **Thread**: comments, one level of replies, images, likes, New/Top sort, reports; `DEV` and
  "holds x%" badges. User text is rendered as text only, with control, bidi and zero-width
  characters stripped; social links show their domain and open with `rel="noopener noreferrer"`.
- **Honesty**: TESTNET strip, everything in DEGEN, no USD; lookalike tickers/names of verified tokens
  get a warning on the coin page; hidden coins open behind a moderation banner.
- Every transaction carries the memo `degen:app=pump;v=1`.
