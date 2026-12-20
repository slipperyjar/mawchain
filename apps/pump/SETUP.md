# Degen Pump — manual setup

Pump has no secrets and no app-specific configuration. Three things need attention on a local
machine and before the first public deploy.

## 1. Open the app on `127.0.0.1` locally

The local API runs on `http://127.0.0.1:8080` and sets the ADR-036 session cookie with
`SameSite=Lax`. Browsers treat `localhost:3003` → `127.0.0.1:8080` as cross-site, so the cookie is
not sent and every signed-in action (image upload, comments, likes, profile edits) answers `401`.

- Open `http://127.0.0.1:3003` (the Playwright config does the same).
- `APP_URLS` for `local` in `chain.json` still point at `localhost:300x`, so links between apps on
  localnet land on `localhost`. Aligning the local hosts of the apps and the API is a P00/P06
  follow-up (see the roadmap); on devnet and testnet all apps and the API share one site and the
  cookie works.

## 2. Coin images on chain need `https` or `ipfs` URLs

`x/token` accepts image URLs with the schemes in its `allowed_image_schemes` param (default
`https`, `ipfs`; plain `http` is never allowed). On localnet without S3 the API stores uploads in
`MEDIA_DIR` and serves them as `http://127.0.0.1:8080/media/{sha}.webp`, so the deploy form shows
the image in the preview but deploys the coin **without an on-chain image** and says so.

To test images end to end:

- run the API with R2/S3 configured and `MEDIA_BASE_URL` set to an `https` origin
  (`services/api/SETUP.md`), or
- check on devnet, where media are served from `https://media.<domain>`.

## 3. E2E prerequisites

```bash
pnpm dev:stack                                    # localnet with the test accounts funded
PW_CHROMIUM_PATH=/path/to/chromium pnpm --filter @degen/pump e2e
```

- The run signs with the localnet **test-only** keys of
  `chain/scripts/genesis/test-mnemonics.env` (ALICE, BOB, FAUCET, TREASURY_OP). They are public and
  must never hold value. Point `E2E_MNEMONICS_FILE` at another file to use other accounts.
- One run spends about 9 300 DEGEN from TREASURY_OP (the buy to graduation) and a few hundred from
  the other accounts; the genesis allocations cover hundreds of runs.
- `PW_CHROMIUM_PATH` is optional; without it Playwright uses its own browser
  (`pnpm exec playwright install chromium`).

## What to check by hand

- [ ] Phone, in the X in-app browser: board scroll, `/create` with the image crop (touch drag and
      pinch-free zoom with the slider), the coin page with the sticky Buy/Sell bar and the sheet.
      **UNVERIFIED** without a device.
- [ ] The full cycle on devnet: deploy → trade → graduate → Swap. **UNVERIFIED** until devnet runs.
- [ ] A real wallet: Degen Wallet (P08), Keplr and Leap (connect, sign a trade, ADR-036 sign-in).
      E2E used a Keplr stand-in.
- [ ] A coin image through `https` media lands on chain and shows on the board, the coin page and
      in Scan.
- [ ] Sound toggle: off by default, a click on new trades when on.
- [ ] `prefers-reduced-motion`: no slide-ins, stamps or digit rolls.
