# SETUP — Degen Wallet extension (P08)

Manual steps: installing a build, preparing a Chrome Web Store listing, shipping updates, running the E2E suite.
Nothing here needs secrets. A P19 security review must pass before anything is published.

## 1. Install with "Load unpacked"

```bash
pnpm i
pnpm --filter @degen/wallet-ext build          # testnet → apps/wallet-ext/.output/chrome-mv3-testnet
# or: build:devnet → .output/chrome-mv3-devnet, build:local → .output/chrome-mv3-dev (localnet)
```

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** → pick the output folder above.
3. Pin "Degen Wallet" in the toolbar, open it, create or import a wallet.
4. Check on any https page: DevTools console → `window.degen.isDegen` is `true`, and
   `window.dispatchEvent(new Event('degen:requestProvider'))` triggers a `degen:announceProvider` event.

After a rebuild press the reload icon on the extension card. The vault survives reloads (it is in
`chrome.storage.local`); the session does not, so the wallet asks for the password again.

Removing the extension deletes the vault. Write the recovery phrase down before testing removal.

## 2. Chrome Web Store listing

1. `pnpm --filter @degen/wallet-ext zip` → `apps/wallet-ext/.output/degen-wallet-<version>-chrome.zip`. The zip is the
   testnet build and has passed the bundle check.
2. Developer dashboard → New item → upload the zip.
3. Store listing:
   - **Name / short description**: from the manifest ("Degen Wallet", "Testnet wallet for the maw1 network … Tokens
     have no value."). Do not mention other wallets or products.
   - **Icons**: `public/icon/128.png` is the store icon (regenerate all sizes with `pnpm --filter @degen/wallet-ext icons`
     after a brand change).
   - **Screenshots** (1280×800 or 640×400, at least one): popup home with balances, a send review with balance changes,
     a dApp connect request, a sign-in request. Use a fresh testnet wallet; never show a recovery phrase.
   - **Category**: Developer Tools. **Language**: English.
4. Privacy tab:
   - **Single purpose**: "A testnet wallet for the maw1 network: holds keys locally, signs transactions and messages
     that the user approves, and connects to websites through `window.degen`."
   - **Permission justifications**: `storage` — the encrypted vault, settings and connected sites; `alarms` — auto-lock
     after inactivity; host permissions — the network's RPC, REST and API endpoints (balances, simulation, broadcast)
     and the phishing blocklist on the project domain; content scripts on all https pages — inject the wallet provider
     so websites can request a connection (nothing is read from pages); optional hosts — only when the user adds a
     custom node.
   - **Remote code**: No.
   - **Data usage**: no personal data is collected or sent; keys never leave the device. The extension talks only to the
     network endpoints above and to sites the user connects.
   - **Privacy policy text** (host it at `https://{DOMAIN}/wallet-privacy`):
     > Degen Wallet is a testnet wallet. Your recovery phrase and private keys are encrypted with your password and
     > stored only in your browser. The extension does not collect analytics or personal data. It sends requests only to
     > the network endpoints you select (to read balances and broadcast transactions you approve) and fetches a public
     > phishing blocklist. Testnet tokens have no value.
5. Visibility: **Unlisted** for the alpha; testers install by link.

## 3. Updates

- The extension version equals the `@degen/sdk` version (`manifest.version`, enforced by `test/manifest.test.ts`).
  Bump the SDK first, then `pnpm --filter @degen/wallet-ext zip` and upload the new zip; Chrome updates installed
  copies within a few hours.
- A changed `permissions` or `host_permissions` list makes Chrome disable the extension until the user accepts the new
  warning. The bundle check fails on any permission change so it cannot happen by accident; update
  `scripts/check-bundle.ts` deliberately, and get P19 sign-off.
- Never ship a build made with `build:local` (it targets 127.0.0.1 by default).

## 4. After `pnpm rename` (freeze list, 04 §4)

The name, the bech32 prefix, the denom, the domain and every host permission are compiled in from `chain.json`.
After `pnpm rename` → `pnpm codegen`: rebuild, re-run `pnpm --filter @degen/wallet-ext test`, regenerate icons if the
insignia changed, and upload a new version. Installed copies keep their old vault, whose account list stores
addresses with the old prefix (and a new `COIN_TYPE` derives different keys): testers reset the wallet in Settings and
import their phrase again. This is why the rename belongs before the public testnet.

## 5. E2E suite

```bash
make -C chain build && make -C chain localnet     # or: pnpm dev:stack
DEGEN_E2E=1 pnpm --filter @degen/wallet-ext e2e
# with a preinstalled Chromium of another Playwright revision:
DEGEN_E2E=1 CHROMIUM_PATH=/path/to/chromium pnpm --filter @degen/wallet-ext e2e
```

The global setup builds `.output/chrome-mv3-dev` (local network). The suite serves a test dApp on
`http://localhost:4173`, so that port must be free. It uses the public TEST ONLY keys of
`chain/scripts/genesis/test-mnemonics.env` (alice creates a coin, the faucet key funds the new wallet).
