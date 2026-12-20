# @degen/wallet-ext — Degen Wallet (Chrome extension)

Chrome MV3 extension built with WXT (P08 §3, §5). It injects `window.degen` (02 §5) into pages, keeps the encrypted
vault in `chrome.storage.local`, and runs the shared wallet engine and screens from `@degen/wallet-core`.

## Run

```bash
pnpm i
make -C chain localnet                      # or `pnpm dev:stack`
pnpm --filter @degen/wallet-ext dev         # WXT dev mode: opens Chromium with the extension (local network)
pnpm --filter @degen/wallet-ext build       # testnet build → .output/chrome-mv3-testnet + bundle check
pnpm --filter @degen/wallet-ext zip         # testnet build → .output/degen-wallet-<version>-chrome.zip
```

| Script               | Output                                                      |
| -------------------- | ----------------------------------------------------------- |
| `build`              | `.output/chrome-mv3-testnet` (testnet endpoints by default) |
| `build:devnet`       | `.output/chrome-mv3-devnet`                                 |
| `build:local`        | `.output/chrome-mv3-dev` (localnet)                         |
| `zip`                | Chrome Web Store upload (`wxt zip --mode testnet`) + check  |
| `check:bundle <dir>` | the bundle review below on any output folder                |
| `icons`              | regenerates `public/icon/*.png` and the web wallet icons    |

Every build ends with `scripts/check-bundle.ts`: no `eval` calls or `new Function`, no remote scripts, none of the
public test mnemonics (any three consecutive words) in the code, and a manifest with exactly the reviewed permissions
and CSP. Install the result with "Load unpacked": `SETUP.md`.

## Env

None at build or run time (`.env.example`). The network is the WXT mode; the user switches it in Settings → Network.
E2E uses `DEGEN_E2E` and `CHROMIUM_PATH` (see `SETUP.md` §5).

## Pages and entry points

| Entry                    | What                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| `popup.html`             | toolbar popup 360×600; `popup.html?view=tab` is the same wallet in a full tab ("Expand")        |
| `approval.html`          | dApp request window (380×640), opened by the background for each new request, closes when empty |
| `background.js`          | service worker: engine, `ProviderHost`, UI port server, auto-lock alarm, approval window        |
| `content-scripts/inpage` | MAIN world, `document_start`, top frame: `window.degen` + `degen:announceProvider`              |
| `content-scripts/relay`  | ISOLATED world: page ⇄ background over a `chrome.runtime` Port                                  |

In-app routes are the same as the web wallet (`/`, `/send`, `/receive`, `/swap`, `/stake`, `/names`, `/sites`,
`/settings`, `/requests`), with hash history inside the extension pages.

## Manifest

- `permissions`: `storage`, `alarms`. No `tabs`, no `scripting`, no `<all_urls>` host access.
- `host_permissions`: RPC, REST and API hosts of every environment in `@degen/config` plus `https://{DOMAIN}/*` (the
  phishing blocklist). `optional_host_permissions` are asked at runtime only when the user saves a custom node.
- Content scripts on `https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`, top frame only.
- CSP `script-src 'self'; object-src 'self'; base-uri 'none'; frame-ancestors 'none'`.
- `version` = the `@degen/sdk` version (a test keeps `package.json` in step). Name and hosts come from `chain.json`:
  rebuild after `pnpm rename`.

## Security

- The origin of a provider call comes from the Port sender (`frameId 0`, http/https), never from the message. UI ports
  are served only for this extension's own pages.
- The unlocked session lives in `chrome.storage.session` sealed with AES-GCM under a non-extractable key kept in the
  extension's IndexedDB; locking or resetting rotates the key. Auto-lock runs on `chrome.alarms`, so it fires even after
  the service worker was stopped.
- A request window that the user closes rejects its pending requests with `4001`.
- Full checklist: `packages/wallet-core/README.md`. A P19 review is required before publishing.

## Tests

```bash
pnpm --filter @degen/wallet-ext test                     # manifest, version sync, sender checks, bundle checker
DEGEN_E2E=1 pnpm --filter @degen/wallet-ext e2e          # Playwright with the extension on a running localnet
```

The E2E run covers onboarding (and that storage holds no phrase), funding from the genesis faucet key (MOCK of the
faucet app), send with balance changes, the TA transfer block, connect from a test dApp (`4100` before), a curve buy
signed through `window.degen`, and an ADR-036 sign-in verified with `verifyAdr036`.
