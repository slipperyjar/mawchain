# @degen/names — name registry

Claim and manage `.degen` names (block **P16**, x/names in `docs/knowledge/01-chain-spec.md` §9).
A name is shown instead of an address in every app and works as a send target.

Port: `APP_PORTS.names` (3012) from `@degen/config`. Transactions carry the memo
`degen:app=names;v=1`.

## Routes

| Path          | What                                                                                                                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/?q=`        | Big search with live availability (`Resolve`), the naming rules as you type, price for 1–5 years, "Taken — expires in…" with the owner, lookalike warning for verified names, claim with an optional "set as primary" step |
| `/:name`      | Owner, expiry, grace end, the resolving address with its emoji spelling, records, primary badge; owner actions: Renew, Transfer (recipient resolved and confirmed in both spellings), Set / Remove primary, Edit records   |
| `/my`         | Your names sorted by expiry, `--wait` highlight under 30 days, bulk renew in one transaction                                                                                                                               |
| anything else | Not found screen                                                                                                                                                                                                           |

## Run

```bash
pnpm dev:stack                              # localnet: degend + postgres + redis + indexer + api
pnpm dev --filter @degen/names              # http://localhost:3012 against localnet
pnpm --filter @degen/names build            # testnet build into dist/
pnpm --filter @degen/names build:devnet     # devnet
pnpm --filter @degen/names build:local      # production bundle against localnet endpoints
pnpm --filter @degen/names preview          # serve dist/ on :3012
```

## Tests

```bash
pnpm --filter @degen/names test             # vitest: name rules vs SDK verdict, lookalikes, records, time, bulk renew maths
pnpm --filter @degen/names e2e              # Playwright on a running localnet (see below)
```

The e2e suite needs the full local stack (`pnpm dev:stack`: chain REST on 1317, Indexer API on 8080) and a Chromium (`CHROME_PATH`, e.g. `/opt/pw-browsers/chromium` in the dev container). It
builds `.tmp/dist-e2e/` with `VITE_NAMES_E2E=1`, which swaps the browser wallet for a local signer fed
by the public test mnemonics of `chain/scripts/genesis/test-mnemonics.env`. That signer exists only
in the e2e bundle and only talks to a `local` network; regular builds never contain it.

The run claims a random `e2e…` name for alice with primary set in the same transaction, checks
memo and messages on chain, sets an NFT avatar (a collection and NFT are minted in `beforeAll`) and
an X link, renews for a year, transfers to bob, and confirms the indexer followed. A second test
checks the lookalike warning and that punycode is refused.

## Env

None. Every URL comes from `@degen/config` for the Vite mode (`production` → testnet,
`devnet`, `development` → local). `VITE_NAMES_E2E` is a build switch for the e2e bundle only, not
a secret. There is no `.env.example` on purpose.

## How it works

- **The chain decides.** Prices come from `QueryPrice`, the client only shows them and sends the
  intent (`MsgRegister`, `MsgRenew`, `MsgTransfer`, `MsgSetPrimary`, `MsgSetRecords`). Totals are
  `BigInt` sums of integer base units.
- **Rules mirror the chain.** `src/lib/rules.ts` explains each rule while you type, but the verdict
  is `isValidName` from `@degen/sdk`, the same check the transaction builder runs. Unicode and
  `xn--` never pass. Records are validated field by field through `msgs.names.setRecords`.
- **Lookalikes.** A curated list of verified names (`src/lib/verified.ts`: the network name, every
  app, service words) is compared by confusable skeleton (`deqen` → `degen`) and, for 5+ characters,
  by one edit. The warning never blocks a claim.
- **Avatars are earned.** The avatar picker lists the wallet's NFTs from the Indexer API
  (`/wallets/:addr/nfts`). An avatar is drawn only while the chain reports `avatar_verified`
  (the owner still holds the NFT); otherwise the camo fallback shows.
- **User text is untrusted.** Records are cleaned of control, bidi and zero-width characters,
  links render only for plain `https` URLs with `rel="noopener noreferrer nofollow ugc"`.
- **Indexer lag.** After a transaction the app reads the chain right away and refreshes indexer data
  again 3 s later.

## Deploy

`netlify.toml` builds `@degen/names` and publishes `apps/names/dist` with an SPA fallback
(`_redirects`). UNVERIFIED: no Netlify site is linked yet.

## What to check by hand

1. On a phone (in-app X browser): search a name, see the rules tick as you type, claim it with
   "Set as my primary name" on; the wallet shows two messages in one transaction.
2. Search a taken name: "Taken — expires in…" and the owner name or address.
3. Open your name: Edit records, pick an NFT you own as avatar, add an X link; transfer that NFT
   away and check that the avatar falls back to camo.
4. Transfer a name to another `.degen` name: the confirm step shows the full resolved address.
5. `/my` with a name under 30 days to expiry: amber highlight, "Select expiring", bulk renew total.
6. Type `deqen` or `d3gen`: the lookalike warning appears; type `xn--abc`: the rules refuse it.
