# @degen/wallet-core — Degen Wallet core (P08)

Everything the web wallet (`apps/wallet-web`) and the Chrome extension (`apps/wallet-ext`) share: the encrypted
vault and keyring, the wallet engine, risk and phishing checks, the `window.degen` provider protocol, and every wallet
screen as React components. The two apps only add storage, transport and a mount point.

## Entry points

| Import                                | What                                                                                                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@degen/wallet-core`                  | `WalletEngine` (implements the JSON-only `WalletBackend`), vault, keyring, settings, risk, phishing (`checkOrigin`, `fetchRemoteBlocklist`), stores (`MemoryStore`) |
| `@degen/wallet-core/ui`               | `WalletApp` (all screens, TanStack Router), `WalletPlatform`, review helpers, `wallet.css` via `@degen/wallet-core/ui/styles.css`                                   |
| `@degen/wallet-core/provider`         | wire protocol of `window.degen` (02 §5), error codes, `createProvider`, `windowTransport`, `announceProvider`, `startContentRelay`                                  |
| `@degen/wallet-core/inpage`           | the page-world provider only (no engine, no secrets)                                                                                                                |
| `@degen/wallet-core/content`          | the isolated-world relay page ⇄ background                                                                                                                          |
| `@degen/wallet-core/extension`        | background plumbing: `ProviderHost`, UI port RPC (`serveUiPort`, `createRuntimeBackend`), `ChromeStorageStore`, `SealedSessionStore`, `AlarmScheduler`, `portPair`  |
| `@degen/wallet-core/web`              | the popup provider bridge of `wallet.{DOMAIN}/connect?origin=…` (`createPopupBridge`, `parseConnectOrigin`)                                                         |
| `@degen/wallet-core/stores/indexeddb` | `IndexedDbStore` for the web vault                                                                                                                                  |

## How it fits together

```
dApp page ── window.degen (inpage, MAIN world)
   │ postMessage: own window, own origin, per-page channel nonce
content relay (ISOLATED world)
   │ chrome.runtime Port "degen-wallet:provider" (origin = port.sender, top frame only)
background service worker ── ProviderHost ── WalletEngine ── vault in chrome.storage.local (encrypted)
   │ Port "degen-wallet:ui" (extension pages only)          └─ session in chrome.storage.session (sealed)
popup / full tab / approval window ── WalletApp (React)

dApp without the extension ── connectWallet('degen-web') ── window.open(wallet.{DOMAIN}/connect?origin=…)
   │ postMessage with exact origin + window checks on both sides
web wallet page ── createPopupBridge ── WalletEngine (vault in IndexedDB, key in memory only)
```

The engine owns every decision: origin permissions, the request queue (5 minutes, then `4002`), simulation and balance
changes, risk levels, auto-lock. The UI and the transports pass intents and JSON only.

## Addresses

Every screen that shows the user's own address shows both spellings (02 §8.1): `maw1…` and the 22-emoji form, each
with its own copy button (`src/ui/address.tsx`: `AddressSpellings` in full on Receive and "Meet your address",
`AddressPair` in short on the balance card; the short emoji also marks the signing account in request windows and
every account address in a tx review). Send accepts `maw1…`, an emoji address or a name, and shows what it resolved
to before anything is built. QR codes, payment links and everything signed keep `maw1…`.

## Security checklist (P08 §6)

| Rule                                                                                                            | Where                                                                        | Test                                                               |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Vault encrypted with PBKDF2-SHA256 600k + AES-GCM (`@degen/sdk/crypto`)                                         | `vault.ts`                                                                   | `vault.test.ts` (round trip, wrong password, v1 → v2 migration)    |
| Password ≥ 8 characters with a strength check                                                                   | `password.ts`, `PasswordField`                                               | `password.test.ts`                                                 |
| Mnemonic and key never in storage as plaintext, logs or error messages                                          | engine keeps secrets in memory; errors are generic                           | `engine.test.ts` (store dump), extension bundle check, E2E dump    |
| Decrypted key not in plain form in `chrome.storage.session`                                                     | `SealedSessionStore` (AES-GCM, non-extractable key in IndexedDB)             | `extension-plumbing.test.ts`                                       |
| Clipboard cleared 60 s after copying the phrase or key                                                          | `clipboard.ts`, `CopySecretButton`                                           | `clipboard.test.ts`                                                |
| Auto-lock (15 min default, 1–60) that survives a stopped service worker                                         | engine scheduler, `AlarmScheduler`                                           | `engine.test.ts`, `extension-plumbing.test.ts`                     |
| Origin from the transport only, never from a message                                                            | `ProviderHost` (port sender), popup bridge (`event.origin` + `event.source`) | `provider-relay.test.ts`, `web-popup.test.ts`                      |
| No `connect` → `4100` on every signing method; events only to connected sites                                   | engine, `ProviderHost.emit`                                                  | `provider-relay.test.ts`, E2E                                      |
| Phishing: big origin, `OFFICIAL` for `*.{DOMAIN}`, blocklist, look-alikes                                       | `phishing.ts`, `OriginHeader`                                                | `phishing.test.ts`                                                 |
| `danger` (unknown type, authz grant/exec, TA recipient, other signer, sign-in domain mismatch) needs a checkbox | `risk.ts`, `RiskPanel`                                                       | `risk.test.ts`, `decode-screen.test.tsx`                           |
| Transfers to a TA are blocked                                                                                   | `useRecipient` (Send), `risk.ts`                                             | `risk.test.ts`, E2E                                                |
| User text cleaned (control, bidi, zero-width) and never rendered as HTML                                        | `cleanText` / `cleanMultiline` from `@degen/ui` everywhere                   | `engine.test.ts` (account names), decode tests                     |
| No remote code, no `eval`, no third-party scripts                                                               | extension CSP, web CSP (`netlify.toml`)                                      | `apps/wallet-ext/scripts/check-bundle.ts`, `apps/wallet-web` tests |

A P19 security review is mandatory before the extension is published.

## Tests

```bash
pnpm --filter @degen/wallet-core test        # vitest: vault, derivation, engine, risk, phishing, decode screens,
                                             # provider relay, extension plumbing, web popup provider, clipboard
pnpm --filter @degen/wallet-core typecheck
pnpm --filter @degen/wallet-core fixtures:degend   # regenerate test/fixtures/degend-keys.json (needs chain/build/degend)
```

`test/fixtures/degend-keys.json` holds addresses that `degend keys add --recover` derived from the public TEST ONLY
mnemonics; the derivation test checks the wallet against them.
