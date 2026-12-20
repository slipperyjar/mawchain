# @degen/wallet-web — Degen Wallet (web)

The web build of Degen Wallet at `wallet.{DOMAIN}` (P08 §4). Same screens as the extension (`@degen/wallet-core/ui`),
with the encrypted vault in IndexedDB and the decrypted key only in the page's memory: a reload or a closed tab locks
the wallet. Onboarding says it plainly: "Browser wallet — use the extension for daily use".

It is also the **popup provider** for dApps without the extension: `connectWallet('degen-web')` from `@degen/sdk/wallet`
opens `/connect?origin=<dApp origin>`, and the page answers provider calls over `postMessage` (02 §5).

## Run

```bash
pnpm i
pnpm dev:stack                              # localnet node (+ indexer/API with the data profile)
pnpm dev --filter @degen/wallet-web         # http://localhost:3001 (APP_PORTS.wallet), local network
```

| Script              | Network                                                              |
| ------------------- | -------------------------------------------------------------------- |
| `pnpm build`        | testnet (`vite build --mode testnet`) → `dist/`                      |
| `pnpm build:devnet` | devnet                                                               |
| `pnpm build:local`  | localnet (`--mode development`; Vite reserves the mode name `local`) |
| `pnpm preview`      | serves `dist/` on port 3001                                          |

The network is picked by the Vite mode through `@degen/config` (`getEnv`); the user can switch it in Settings → Network.

## Env

None. The app has no secrets and reads no variables; endpoints come from `packages/config/chain.json`. See
`.env.example`.

## Routes

| Route               | Screen                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `/`                 | Home: DEGEN balance, Tokens (portfolio, PnL, origin badges, "Hidden (n)"), NFTs, Activity |
| `/send?to=&denom=`  | Send: address or `name.degen`, QR scan, token, amount with MAX, memo, review              |
| `/receive`          | Address, QR, copy, primary name, payment link                                             |
| `/swap?in=&out=`    | Mini swap on `@degen/sdk/router`, deep link into Swap                                     |
| `/stake`            | Validators, delegate, undelegate, redelegate, claim rewards                               |
| `/names`            | My names, set primary, link to Names                                                      |
| `/sites`            | Connected sites, revoke                                                                   |
| `/settings`         | Accounts, security (auto-lock, reveal phrase, password), network, display, reset          |
| `/requests`         | Pending dApp requests                                                                     |
| `/connect?origin=…` | Popup provider window for that exact origin (opened by a dApp)                            |

Without a vault every route shows onboarding; with a locked vault, the unlock screen.

## Security

- Hosting headers (`netlify.toml`): CSP `script-src 'self'` (no inline, no eval, no third-party scripts),
  `frame-ancestors 'none'` and `X-Frame-Options: DENY` (no clickjacking of approvals), `Permissions-Policy` allows the
  camera for QR scanning only, `Referrer-Policy: no-referrer`. `Cross-Origin-Opener-Policy: unsafe-none` keeps the
  `window.opener` link the popup provider needs.
- `/connect` accepts messages only from `window.opener` with exactly the `?origin=` origin and posts answers only to that
  origin; it says `ready` only after a wallet exists. The full checklist is in `packages/wallet-core/README.md`.
- No `fetch` in the app: data goes through `@degen/sdk` / `@degen/react`.

## Tests

```bash
pnpm --filter @degen/wallet-web test        # onboarding warning, honesty strings, /connect errors, hosting headers
pnpm --filter @degen/wallet-web typecheck
```

The wallet logic is tested in `packages/wallet-core`, the popup provider end to end in
`packages/wallet-core/test/web-popup.test.ts`. Deployment: `SETUP.md`.
