---
title: Terminal
description: Trading wallets, their risks, Pulse columns and hotkeys.
---

[Terminal]({{url.trade}}) is built for speed: one-click buys from Pulse, positions and PnL per
wallet, hotkeys. It trades from **trading wallets**, hot keys that live in your browser.

## Trading wallets

- A trading wallet is a fresh secp256k1 key created in your browser, encrypted with your terminal
  password and stored in IndexedDB. You can keep up to five, each with a label.
- Unlock it once per session: the decrypted key lives only in the memory of that tab and locks
  itself after a period of inactivity.
- **Deposit** from your main wallet ({{short}} Wallet, Keplr or Leap) with a normal transfer;
  **Withdraw** sends back to your main address.
- **Export** shows the private key after you re-enter the password; **Import** takes an existing key.
- A multi-wallet buy splits one order across the selected wallets in parallel transactions.

:::danger[Hot wallet in this browser. Keep only what you trade.]
A trading wallet signs without a confirmation popup; that is what makes it fast. Anyone with access
to the unlocked tab, a malicious browser extension or a stolen device can move its funds. Keep a
small balance there and the rest in your main wallet. Keys never leave the browser: no request
from the terminal carries a key.
:::

Your main address can sign in (a signature, not a transaction) to sync settings, the watchlist and
tracked wallets between devices.

## Pulse

Three live columns, fed by the indexer:

| Column        | Shows                                                           |
| ------------- | --------------------------------------------------------------- |
| New Pairs     | coins on the curve, younger than 60 minutes, less than 60% sold |
| Final Stretch | coins on the curve with at least 60% sold                       |
| Migrated      | coins that graduated in the last 24 hours, newest first         |

Each card shows age, market cap, volume, transactions, holders, top 10 share, creator share,
snipers, curve progress and flags such as `DEV SOLD`, `BUNDLED` and `BOOSTED`. How these numbers are
computed is explained in [Screener](/products/screener/).

## Hotkeys

Turn them on in the terminal settings.

| Key           | Action               |
| ------------- | -------------------- |
| `B`           | Buy with preset 1    |
| `1`–`4`       | Choose a buy preset  |
| `S`           | Sell 50%             |
| `Shift` + `S` | Sell 100%            |
| `/`           | Search               |
| `P`           | Pulse                |
| `Esc`         | Close the sheet      |
| `?`           | Show the cheat sheet |

Every terminal transaction carries the memo `{{memoPrefix}}trade;v=1`.
