# @degen/config

The **only** place network parameters live. `chain.json` (contract: `docs/knowledge/01-chain-spec.md` §1) is
validated against `chain.schema.json` and turned into typed constants for TypeScript and Go. Nothing else in the repo
may hardcode the network name, bech32 prefix, denom, chain IDs, domains or app ports.

## Files

| File                | What                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chain.json`        | network identity: brand, prefix, coin type, denom, chain IDs and endpoints per env, gas price, memo tag, TA vanity suffix, SIM USD rate, app ports |
| `chain.schema.json` | JSON Schema (draft 2020-12); extra semantic rules live in `scripts/lib/config.ts`                                                                  |
| `src/generated.ts`  | **generated** constants (see below)                                                                                                                |
| `src/env.ts`        | `getEnv()` / `parseEnv()`                                                                                                                          |
| `src/index.ts`      | public entry: generated constants + `endpoints()`, `appUrl()`, `chainInfo()`, `hdPath()`, `APP_DIRS`                                               |
| `scripts/`          | `codegen`, `validate`, `rename`, `vectors-check`, `check-go-params`                                                                                |
| `vectors/`          | shared Go ↔ TS test vectors (see `vectors/README.md`)                                                                                              |

## What `pnpm codegen` writes

| Output                             | Contents                                                                                                                                                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/config/src/generated.ts` | `CHAIN`, `BRAND`, `DENOM`, `BECH32`, `COIN_TYPE`, `COIN_TYPE_STATUS`, `HD_PATH_TEMPLATE`, `GAS_PRICE`, `MEMO_APP_TAG_PREFIX`, `TA_VANITY_SUFFIX`, `SIM_USD_RATE`, `ENDPOINTS[env]` (incl. `rpcWs`, `apiWs`), `APP_PORTS`, `APP_URLS[env]`, `KEPLR_CHAIN_INFO[env]` |
| `chain/app/params/zz_generated.go` | `Bech32Prefix` (+ derived HRPs), `CoinType`, `BaseDenom`, `DisplayDenom`, `DenomExponent`, `MinGasPrices`, `ChainIDs`, … — package `params`, **no imports**                                                                                                        |
| `apps/hub/public/chain-info.json`  | Keplr `experimentalSuggestChain` payload for the public testnet (01 §16)                                                                                                                                                                                           |
| `infra/localnet/chain.env`         | `DEGEN_*` identity for docker compose services                                                                                                                                                                                                                     |

Codegen is pure and idempotent: the same `chain.json` gives byte-identical files, and CI fails if the committed files
differ from a fresh run.

App URLs: hub on the apex `https://{domain}`, every other app on `https://{app}.{domain}`; devnet mirrors this under
`devnet.` (`https://swap.devnet.{domain}`), the same way chain endpoints do in `chain.json`; locally
`http://localhost:{port}`.

## Usage

```ts
import { BRAND, DENOM, BECH32, endpoints, appUrl, getEnv, hdPath } from '@degen/config';

const { rpc, api, apiWs, chainId } = endpoints(); // current env
const scan = appUrl('scan'); // https://scan.<domain> on testnet
const path = hdPath(0); // m/44'/<coinType>'/0'/0/0
```

`getEnv()` resolves the environment:

| Where                                | Source                             | Notes                                                                                            |
| ------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------ |
| Vite apps                            | `import.meta.env.MODE`             | `vite --mode devnet`, `vite build --mode testnet`; plain `vite build` (`production`) → `testnet` |
| Node (services, scripts)             | `DEGEN_ENV=local\|devnet\|testnet` |                                                                                                  |
| nothing set / `development` / `test` | —                                  | `local`                                                                                          |

Unknown explicit values throw, so a typo never points an app at the wrong network.

## Commands (from the repo root)

| Command                                                                                                      | What                                                                    |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `pnpm codegen`                                                                                               | regenerate every derived file                                           |
| `pnpm codegen:check`                                                                                         | regenerate, then fail if git shows changes (CI)                         |
| `pnpm config:validate`                                                                                       | validate `chain.json` (schema + semantic rules)                         |
| `pnpm go:params-check`                                                                                       | gofmt + vet + build `chain/app/params` in an isolated module (needs Go) |
| `pnpm rename --name "<Brand>" --prefix <hrp> --denom <u…> --display <TICKER> --domain <d> [--short <Short>]` | edit `chain.json` and run codegen; any subset of flags                  |
| `pnpm vectors:check`                                                                                         | vector files vs. `vectors/README.md` and roadmap statuses               |
| `pnpm --filter @degen/config test`                                                                           | unit tests                                                              |

`pnpm rename` checks the HRP (lowercase letters only, 1–83 chars), denom (`u…`), ticker and domain, keeps the gas
price amount when the denom changes, and prints the **freeze list** (`docs/knowledge/04-roadmap.md` §4) whenever a
frozen value changes. It does not touch chain IDs or `coinType`: edit those in `chain.json` by hand, then
`pnpm codegen`. Revert a trial rename with `git checkout -- .`.

## Env

None: this package reads no secrets. `DEGEN_ENV` only selects the environment in Node.
