# @degen/bridge — MAW Bridge

Move test assets between the chain and the external testnets and back (block **P14**). The
internal code name stays `degen` (package names, the `degen` side id in links); the public name
comes from `brand` in `chain.json`. A deposit locks
ETH or test USDC in `DegenBridge` on the EVM side, or SOL or test USDC in the `degen_bridge` program
on Solana; the attesters vote on Degen and the wrapped token is minted. A withdrawal burns the
wrapped token on Degen; the attesters sign the release and a relayer pays it out.

> Testnet bridge operated by a federated set of attesters. Do not send mainnet assets.

Local port: `APP_PORTS.bridge` = **3006** (`docs/knowledge/00-overview.md` §6).

## Look

MAW design system (03): every page opens with a mono eyebrow, a display title and one lead line
over the cyan field; the form is a glass card with two white "wells" for From and To (each with its
wallet chip) joined by an ink flip button. The tracker is a vertical timeline (done steps filled
ink, the live step white, a failed step red). Status words (Open, Paused, Backed, Short, In
flight, Arrived) are mono caps with a dot. Mobile first: one column at 390 px, the history and
faucet cards under the form; two columns from 960 px.

## Run

```bash
pnpm i
pnpm dev:stack                           # localnet: degend + postgres + redis + indexer + api
pnpm --filter @degen/bridge dev          # http://localhost:3006 (development mode = localnet)
pnpm --filter @degen/bridge build        # production mode = testnet; `vite build --mode devnet` for devnet
```

Against the bridge E2E stand (`infra/bridge-stand`: localnet + anvil + solana-test-validator +
3 attesters) the app works as is in development mode: the stand uses the localnet ports and the
`local` networks of `packages/config/bridge.json`. The stand runs no indexer, so on it the History
page shows only the local pending cache; the server side of the history (`bridge_in`/`bridge_out`
activity) is covered by the indexer and API integration tests.

The app reads no runtime env: networks, assets, contract addresses, explorers and faucets come from
`@degen/config` (`chain.json` and `bridge.json`) by Vite mode, and there are no secrets.
`.env.example` says so and declares nothing.

## Routes

| Route      | What                                                                                                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`        | The form: From / To (one side is this chain), asset, amount with MAX, recipient (defaults to the connected wallet on the target side), where the deposit lands (both spellings), preview, the action button. Deep links below |
| `/tx/:id`  | Transfer tracker with steps and explorer links on both sides. `in.{chain}.{tx}.{eventIndex}` for a deposit, `out.{outboundId}` for a withdrawal, `burn.{DEGEN_TX_HASH}` until the id is known                                 |
| `/history` | Transfers of the connected addresses: the indexer's `bridge_in` / `bridge_out` activity (`GET /v1/wallets/:addr/activity?kind=bridge_in,bridge_out`) merged with the local pending cache                                      |
| `/status`  | Pause state of every side, backlog (withdrawals waiting for signatures, queued deposits), attesters and threshold, and per asset: daily window, wrapped supply, vault balance and Backed / Short                              |

Deep links (02 §8): `/?from={chain}&to=degen&asset={symbol}` (deposit),
`/?from=degen&to={chain}&asset={symbol}` (withdrawal), optional `&amount={display}`. Unknown
networks or assets are dropped, never guessed.

## How it works

- **Wallets.** Degen through the SDK provider (`DegenProvider appId="bridge"`, Degen Wallet or
  Keplr/Leap). EVM through EIP-6963 discovery plus `window.ethereum` as "Browser wallet", then viem;
  the app asks the wallet to switch to (or add) the network from `bridge.json`. Solana through the
  Wallet Standard (`@wallet-standard/app`), `solana:signTransaction` preferred so the app sends
  through its own RPC. Wallet names are shown as plain text (cleaned, at most 32 characters) and
  without their icons: no third-party brand in the UI.
- **Preview.** You receive exactly the amount sent (no bridge fee on the testnet), the asset's
  minimum and per-transfer maximum, what is left of today's window, and the expected time
  (confirmations × block time or Solana finality + an attestation round). A deposit over today's
  window is accepted and **queued**: it is minted when the window frees up, and the preview says
  so. A withdrawal over the window is refused before signing. Switching to an asset with fewer
  decimals (or a link with too many) cuts the amount to fit instead of refusing it.
- **Emoji addresses (02 §8.1).** A deposit recipient can be typed as `maw1…`, as its 22-emoji
  spelling or as a name. Under the field the form always shows the account the deposit lands on in
  both spellings (`maw1…` and the short emoji form with its own copy button), so a typo in either
  is visible before signing. The tracker shows the recipient of a deposit and the sender of a
  withdrawal the same way. An emoji address typed as a withdrawal destination is refused as "a MAW
  emoji address", not as a malformed EVM address. Links and transactions keep `maw1…`.
- **Validation.** A deposit recipient must be a `maw1…` account. EVM recipients must pass the
  EIP-55 checksum when mixed case; the zero address and the bridge contract are refused. Solana
  recipients must be 32-byte base58 keys, not the system program or the bridge program. A gas
  reserve stays in the source wallet when MAX is used for the native coin (TUNE).
- **Deposit.** EVM: an exact-amount `approve` for tokens, `simulateContract`, the deposit, the
  receipt, then the tracker on `in.{chain}.{txHash}.{logIndex}`. Solana: the deposit instruction
  with the next nonce from the program config; another deposit landing first is reported as
  "Another deposit landed first, try again".
- **Withdrawal.** `MsgBridgeOut` with memo `degen:app=bridge;v=1`; the tracker starts on the Degen
  tx hash and switches to `out.{id}` once `EventOutboundRequested` is read.
- **Tracker.** Deposit sent → Confirmations (n/N) or Finality (processed/confirmed/finalized) →
  Attested (k/M) → Minted (or Queued). Burned → Signed (k/M) → Released (read from the contract's
  `released(id)` or the program's Released PDA).
- **Local cache.** Pending transfers live in `localStorage` (`degen:bridge:transfers`, at most 50,
  30 days, validated on load, synced across tabs) so a closed tab can come back to its tracker.
- **Status and honesty.** A `--wait` banner while any side is paused; the honesty line on every
  page; faucet links for the external testnets (URLs from `bridge.json`) and the Degen faucet;
  amounts are integer base units (`BigInt`) end to end.

## Tests

```bash
pnpm --filter @degen/bridge test          # vitest: lib, tracker, wallets, the full app with a fake API
pnpm --filter @degen/bridge typecheck
```

The flows against real nodes are covered by the E2E stand (`infra/bridge-stand`, seven scenarios).

## What to check by hand

- A deposit and a withdrawal from a phone in the X in-app browser (no Solana or EVM wallet there:
  the app must explain it and still allow tracking).
- Paste an emoji address into the deposit recipient on iOS, Android and Windows: the "Lands on"
  box shows the same `maw1…` as the wallet's Receive screen (glyphs differ by platform; UNVERIFIED
  on real devices).
- The flip button, the route wells and the tracker timeline at 390 px and 1360 px, and with
  `prefers-reduced-motion` (the flip button does not spin).
- An EIP-6963 wallet and a Wallet Standard wallet on Base Sepolia and Solana devnet (UNVERIFIED until
  the contracts are deployed there, `services/bridge-attester/SETUP.md`).
- The `--wait` banner while the guardian pauses one side, and the status page during a queued
  deposit.
