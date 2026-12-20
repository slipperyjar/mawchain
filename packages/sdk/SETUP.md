# SETUP — `@degen/sdk` and `@degen/react` (P05)

What is done by hand here: the integration run on localnet, the mock API server for apps, the manual Keplr and Leap check,
refreshing golden files and Typedoc. The keys in `chain/scripts/genesis/test-mnemonics.env` are public and for tests only.
Do not use them on a real network and do not import them into a wallet with real funds.

## 1. Integration on localnet

```bash
make -C chain localnet                      # a node from scratch: REST :1317, RPC :26657 (wipes ~/.degen or LOCALNET_HOME)
pnpm --filter @degen/sdk test:e2e           # DEGEN_E2E=1 vitest run test/e2e
```

Scenario:

1. A coin with a vanity TA via `grindSalt`.
2. A buy where the SDK quote matches the chain quote to the unit.
3. A sell.
4. Graduation with one large buy and a swap in the new pool.
5. An NFT collection: mint, listing and a buy by a second wallet.
6. Name registration.
7. Amino-only signing (the Ledger path) for a transfer and a curve buy.

Expected result: `6 passed`. If alice is not found, localnet is not running or was not started from
`scripts/localnet.sh`.

## 2. Indexer API mock server (until P06 exists)

```bash
pnpm --filter @degen/sdk mock                          # http://127.0.0.1:8080/v1, ws://127.0.0.1:8080/v1/ws
pnpm --filter @degen/sdk mock -- --tick 500 --seed 7   # more frequent trades, a different market
```

The port comes from the `local` API endpoint in `chain.json`, so apps in `local` mode reach the mock with no setup.
Mock responses carry the `x-degen-mock: 1` header. The data is synthetic: coins, trades, candles, pools, NFTs, names and
blocks. ADR-036 sign-in verifies a real signature. When P06 is ready, stop the mock and run the indexer on the same
port; app code does not need to change.

## 3. Manual Keplr and Leap check

This cannot be checked in CI: it needs a browser with the extension. Until the check is done the path is marked `UNVERIFIED` (roadmap and
DECISIONS).

1. Start localnet (step 1) and the test page:
   ```bash
   pnpm --filter @degen/sdk wallet-check       # http://localhost:3001/wallet-check.html
   ```
   Port 3001 is the wallet app port from `chain.json`, and the localnet CORS allows it. Do not run
   `apps/wallet-web`.
2. In Keplr or Leap create a **separate test** account and import the alice mnemonic from
   `chain/scripts/genesis/test-mnemonics.env`. This account has DEGEN on localnet.
3. On the page pick Network `local`, the wallet and the `auto` mode, press **Connect**. The wallet offers to add the network
   `degen-local-1` (data from `chainInfo` in `@degen/config`). Accept. Expect `PASS connected maw1…` and the balance.
4. Press **Sign in message**. The wallet shows the text per the 02 §6 template. Expect
   `PASS ADR-036 signature verifies with verifyAdr036`.
5. Press **Send 1 udegen to self**. Expect `PASS tx … code 0 height …`. The signing window must show the memo
   `degen:app=wallet;v=1`.
6. Repeat steps 3–5 in `amino only` mode: this is how Ledger signs. The wallet shows the JSON of the
   `cosmos-sdk/MsgSend`.
7. Repeat for the second wallet (Leap).
8. For testnet do the same with Network `testnet`, once the test account has DEGEN from the faucet.

When everything is green, remove the `UNVERIFIED` mark from the "Keplr/Leap" item in `docs/knowledge/04-roadmap.md` (the P05 row) and in
`DECISIONS.md`. Note the extension versions and the date of the check.

## 4. Golden files and vectors

| What                                                | Regenerate                                                     | Check                                                                |
| --------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------- |
| `packages/sdk/test/fixtures/amino-golden.json`      | `cd chain && go test ./app -run TestAminoGolden -update-amino` | `pnpm --filter @degen/sdk test` (`amino.test.ts`)                    |
| `packages/config/vectors/adr036.json`               | `pnpm --filter @degen/sdk vectors:adr036`                      | `pnpm --filter @degen/sdk vectors:adr036 -- --check`, `auth.test.ts` |
| `packages/sdk/src/generated/*` (msg schema, errors) | `pnpm codegen` (or `pnpm codegen:sdk`)                         | `pnpm --filter @degen/sdk codegen -- --check`                        |

Amino golden must be regenerated after any change to proto or to amino message names in Go. Then run the SDK
tests: if the TS converter diverges from the chain, `amino.test.ts` shows the message and the field.

## 5. Typedoc

```bash
pnpm --filter @degen/sdk docs
```

The HTML lands in `apps/docs/public/reference/sdk/`, the JSON in `apps/docs/src/generated/sdk-typedoc.json`. Both paths are in
`.gitignore`. The docs site (P16) runs this command at build time.

## 6. Error → cause

| Symptom                                                        | Cause and what to do                                                                                                   |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `pnpm test` or `pnpm typecheck` fails with `Exec format error` | a Turborepo limitation in this environment (see the root `SETUP.md`); run `pnpm -r run test` / `typecheck`             |
| `size` fails: `core … > 60 KB`                                 | a CosmJS, protobuf or zod import got into `core.ts`; move it back to the full `@degen/sdk` entry                       |
| e2e: `account sequence mismatch`                               | another process sends with the same key in parallel; TxManager retries once, the second time is an error               |
| Keplr: `REJECTED … did not connect`                            | the add-network window was declined, or an old network with the same chain-id exists; delete it in the wallet settings |
| check page: CORS error to `:1317` or `:26657`                  | the page is not open on a port from `chain.json` (`APP_PORTS`); localnet allows only those                             |
