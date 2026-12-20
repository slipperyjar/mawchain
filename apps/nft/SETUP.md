# Degen Market — manual setup

The Market has no secrets and no app-specific configuration. Three things need attention on a
local machine and before the first public deploy.

## 1. Open the app on `127.0.0.1` locally

The local API runs on `http://127.0.0.1:8080` and sets the ADR-036 session cookie with
`SameSite=Lax`. A page on `localhost:3007` is cross-site to it, so the cookie is not sent and the
launch wizard's uploads answer `401`. Open `http://127.0.0.1:3007` (the Playwright config does the
same).

## 2. Local media for collections

`x/nftlaunch` accepts only `https` and `ipfs` URIs, so the wizard puts
`https://media.{DOMAIN}/…` URIs on chain even on localnet (`NFT_URI_BASE_URL` of the API, default
`https://media.{DOMAIN}`). Nothing serves that host locally; instead:

- the API stores the files in `MEDIA_DIR` and serves them under `http://127.0.0.1:8080/media/…`;
- the indexer reads collection metadata from the API: set `METADATA_ALLOW_PRIVATE_HOSTS=true` and
  `NFT_URI_READ_URL` to the API's `/media` (`http://api:8080/media` in `infra/localnet`, which
  already sets both; `http://127.0.0.1:8080/media` when the indexer runs from source);
- the app shows `https://media.{DOMAIN}/…` images from the local API on localnet only.

Without `NFT_URI_READ_URL` the indexer cannot read item names, images and traits on localnet: items
stay as "LOT #n" with no art.

On devnet and testnet, serve the media bucket at `NFT_URI_BASE_URL` (R2/S3 behind
`https://media.{DOMAIN}`, see `services/api/SETUP.md`) and leave `NFT_URI_READ_URL` empty.

## 3. E2E prerequisites

```bash
pnpm dev:stack                                    # localnet with the test accounts funded
PW_CHROMIUM_PATH=/path/to/chromium pnpm --filter @degen/nft e2e
```

- The run signs with the localnet **test-only** keys of
  `chain/scripts/genesis/test-mnemonics.env` (ALICE creates, BOB is allowlisted, FAUCET mints and
  sells, TREASURY_OP makes the offer). They are public and must never hold value. Point
  `E2E_MNEMONICS_FILE` at another file to use other accounts.
- Each run creates a new collection with a random suffix; it does not need a fresh chain. It waits
  for two phase starts (the wizard's times have minute granularity), about 5 minutes in all.
