# @degen/scan — Degen Scan

The explorer of the network (block **P09**). Any tx hash, block height, address, token address,
validator or name opens with one search. Every tx is decoded into plain words from its raw bytes,
address activity exports to CSV, and tx, address and token pages get their own link-preview cards.
Scan is read-only: it signs nothing and holds no keys.

Local port: `APP_PORTS.scan` = **3008** (`docs/knowledge/00-overview.md` §6).

## Run

```bash
pnpm i
pnpm dev:stack                         # localnet: degend + postgres + redis + indexer + api
pnpm --filter @degen/scan dev          # http://localhost:3008 (development mode = localnet)
pnpm --filter @degen/scan build        # production mode = testnet; DEGEN_ENV=devnet for devnet
```

The browser app reads no runtime env: endpoints come from `@degen/config` by Vite mode (or
`DEGEN_ENV` at build time). Only the Netlify functions read env, see [Deploy](#deploy).

## Routes

| Route                  | What                                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `/`                    | Search, network stats (height, block time, TPS, validators, bonded), latest blocks (live over WS `blocks`) and latest txs           |
| `/blocks`              | All blocks, newest first                                                                                                            |
| `/block/:height`       | Header (hash, time, proposer, gas) and the block's txs                                                                              |
| `/tx/:hash`            | Status with a humanized error, signer, fee, gas, memo with the app tag, **decoded messages**, events (folded), raw JSON (collapsed) |
| `/address/:addr`       | Balance, "Funded by", validator block for operators; tabs Activity (type filter, `?kind=`, CSV export), Tokens, NFTs, Names         |
| `/token/:ta`           | Registry data, curve progress, trades and holders, "Open in" links; a collection address redirects to `/collection/:addr`           |
| `/pool/:id`            | Reserves, fee, LP supply, pool trades                                                                                               |
| `/collection/:addr`    | Basic data and a link to Market                                                                                                     |
| `/name/:name`          | Owner, expiry, records, a link to Names                                                                                             |
| `/validators`          | Validators by voting power: commission, uptime, status                                                                              |
| `/validator/:operator` | Details from the chain plus the signed / missed map of the last 100 blocks                                                          |
| `/proposals`           | Governance proposals                                                                                                                |
| `/proposal/:id`        | Status, tally (live while voting), decoded messages                                                                                 |
| `/search?q=`           | Results of `GET /v1/search` for free text                                                                                           |

## How it works

- **Search** is recognized locally before any request (`src/lib/search.ts`): 64 hex (with or
  without `0x`) is a tx, a number (or `#n`) is a block, `maw1…` of 20 bytes is an address, of 32
  bytes a TA (or a collection, resolved on the token page), `mawvaloper1…` a validator, a value
  ending in the TLD a name, 22 emoji an emoji address (02 §8.1: the box shows the `maw1…` it
  resolves to before you press Enter, or says the checksum or length is wrong); anything else goes
  to `/search`. The API search answers an emoji address too.
- **Look** (03 §11): the home page opens on the kit's fluted glass with the ripple mark and the
  search pill; the address page shows the emoji spelling next to `maw1…`.
- **Decoding**: the indexer gives the tx summary; the messages themselves come from the block's
  raw bytes (`client.rest` → `/cosmos/base/tendermint/v1beta1/blocks/{h}` → `decodeTxBytes` →
  matched by hash → `decodeMsg`). Token symbols and decimals are fetched for every TA the messages
  reference; unknown tokens show base units. A message the SDK cannot decode shows as
  "Unknown message" with a warning instead of breaking the page. If the node has pruned the block,
  the indexer's summaries are shown.
- **Validator uptime** reads CometBFT `/commit` for each of the last 100 heights (6 at a time) and
  matches the validator's consensus address (SHA-256 of its ed25519 key, first 20 bytes).
- **CSV export** walks `GET /v1/wallets/:addr/activity` (200 rows per page, at most 10,000 rows) and
  builds the file in the browser. Amounts stay integer base units with their denom. Every cell is
  quoted, cells starting with `= + - @`, tab or CR get a leading apostrophe (no spreadsheet
  formulas), summaries are cleaned of control, bidi and zero-width characters.
- **"Funded by"** comes from `GET /v1/wallets/:addr/meta` (first funder, first seen, tx count).
- **Mobile**: every table becomes a list of cards under 768 px; the bottom tabs are Home, Blocks,
  Validators, Governance, Search.
- **Untrusted text** (token names, memos, records, event attributes) is cleaned by the SDK or
  `stripUnsafe` before display; links pass `safeHttpUrl`; no raw HTML anywhere.

## Link previews (OG)

- `netlify/functions/og.ts` serves `/og/{tx|address|token}/{id}.png` (1200×630) with `renderOg`
  of `@degen/ui/og`. Logic and data in `netlify/lib/og-image.ts`: tx = first message, status,
  block, fee, app; address = name or short address, balance, tokens, txs, first seen;
  token = name, symbol, price and market cap in DEGEN, holders, curve progress or liquidity.
  A missing entity or a failed API call returns the generic card with a 60 s cache; found
  entities are cached 10 minutes in the browser and 1 hour on the CDN.
- `netlify/edge-functions/og-meta.ts` rewrites the OG block of `index.html` for `/tx/…`,
  `/address/…` and `/token/…` so crawlers (which run no JavaScript) see the entity's title and
  card. It runs on Deno and imports only the dependency-free `src/lib/og.ts`.

## Deploy

Netlify site with base directory `apps/scan` (`netlify.toml` holds the build, functions and SPA
fallback). Site env:

| Variable       | Required | What                                                                        |
| -------------- | -------- | --------------------------------------------------------------------------- |
| `DEGEN_ENV`    | yes      | `devnet` or `testnet`: the build's network and the OG function's API        |
| `OG_FONTS_DIR` | no       | Absolute path of the woff fonts if the bundled copy is not found at runtime |

UNVERIFIED until the first deploy: the pnpm workspace install from the base directory, the fonts
reaching the function through `included_files`, the `@resvg/resvg-js` native binary on the
function runtime, and edge function bundling of `src/lib/og.ts`. Check after deploy:
`curl -sI https://<site>/og/tx/<hash>.png` returns `image/png`, and
`curl -s https://<site>/tx/<hash> | grep og:image` shows `/og/tx/<hash>.png`.

## Tests

```bash
pnpm --filter @degen/scan test         # vitest
pnpm --filter @degen/scan typecheck
```

- `decode-fixtures`: every message type of the P06 localnet fixtures decoded from raw bytes and
  rendered, one readable snapshot per type; every registry type renders even when empty.
- `pages`: the real router, SDK clients and React Query over an in-memory API and chain REST built
  from the same fixtures: home, search to tx / block / results, failed tx, address "Funded by" and
  CSV export, activity filter, collection redirect, mobile cards, in-app links.
- `search`, `csv`: every search format; CSV escaping, paging and the row cap.
- `og`, `og-image`: page targets, meta injection and escaping, the edge function, card inputs per
  entity, cache headers, fallbacks, and one real PNG render with the brand fonts.

## What to check by hand

1. Paste a tx hash, a height, an address, a TA, a validator operator address and `anon.degen` into
   the search: each opens its page.
2. Open a curve buy from Pump: the message reads "Buy {SYMBOL} for N DEGEN on curve", the memo
   shows `APP PUMP`, events unfold, raw JSON opens.
3. Open a failed tx (for example a buy with too little DEGEN): the red card says "Not enough DEGEN".
4. Export the CSV of a busy address; open it in a spreadsheet: no formulas run, amounts are exact.
5. A validator page fills its 100-block map; stop the validator for a minute and see missed blocks.
6. On a phone (in-app browser of X): tables are cards, no horizontal scroll, bottom tabs work.
7. After deploy, share a `/tx/…` and a `/token/…` link in a chat that shows previews: the card
   shows the tx summary or the token's name and price in DEGEN.
