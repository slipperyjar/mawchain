# @degen/sdk

The client layer of every Degen Chain app, the bot and the services (block **P05**). One library knows the address
format, Token Addresses, every module message, the AMM and bonding-curve math, the Indexer API and WS protocol,
wallets and ADR-036 sign-in, so apps never deal with Cosmos directly. It runs the same in the browser, a browser
extension, Node 22 and a Web Worker: ESM, tree-shakable, no Node polyfills, no React.

Contracts: `docs/knowledge/01-chain-spec.md` (chain) and `docs/knowledge/02-interfaces.md` (API, WS, provider, links,
vectors). Network parameters come only from `@degen/config` (`packages/config/chain.json`).

## Rules the SDK enforces

- **Amounts are base-unit integers**: `bigint` or decimal strings, never `number`. `toBase('1.5', 6)` is strict
  (no sign, exponent or extra digits). Rounding in the math is always in favour of the pool or protocol, exactly as Go.
- **The chain decides**: the router computes `minOut`/`maxIn` from the user's slippage; fees and rewards are never sent by
  the client.
- **Keys never leave the client.** `LocalSigner` keeps the private key in memory of the page or worker that created it;
  `encryptSecret` is the only way the SDK stores it.
- **Untrusted text** (token names, descriptions, comments, NFT metadata, name records) goes through `cleanText`
  (strips control, bidi and zero-width characters, optional length cap) before display; `decodeMsg` summaries are
  already cleaned. Render the result as text, never as HTML.
- **Every app tx carries the memo** `degen:app=<id>;v=1` (02 §1.6): `TxManager` adds it from `appId`.

## Entry points

`@degen/sdk` re-exports everything below. Import a subpath when bundle size matters.

| Import                          | What                                                                                                                                                                                                                                         |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@degen/sdk/core`               | everything without protobuf and CosmJS: config, address, emoji addresses, ta, amount, math, merkle, names, links, memo, text, errors, api, ws (31 KB gzip)                                                                                   |
| `@degen/sdk/config`             | re-export of `@degen/config` + `getNetwork(env, overrides)` → `Network` (chain id, RPC/REST/API/WS endpoints, denom, gas price, chain info)                                                                                                  |
| `@degen/sdk/address`            | `isAddress`, `isTA` (32 bytes), `isValoper`, `toBech32`, `fromBech32`, `assertAddress`, `normalizeAddress`, `shorten` (03 §6), `shortHash`, `pubkeyToAddress`                                                                                |
| `@degen/sdk/core` (emoji)       | emoji addresses (02 §8.1): `toEmojiAddress`, `fromEmojiAddress`, `isEmojiAddress`, `looksLikeEmojiAddress`, `parseAccountInput` (`maw1…` or emoji → `maw1…`), `shortEmojiAddress`, `EMOJI_ALPHABET`                                          |
| `@degen/sdk/ta`                 | `deriveTA(creator, salt)` (01 §2.3), `deriveCollectionAddress`, `denomFromTA`, `taFromDenom`, `lpDenom`, `grindSalt(creator, suffix, {signal, onProgress, worker})`                                                                          |
| `@degen/sdk/ta/worker`          | Web Worker for `grindSalt` (Vite: `import GrindWorker from '@degen/sdk/ta/worker?worker'`)                                                                                                                                                   |
| `@degen/sdk/amount`             | `toBase`, `fromBase`, `formatAmount`, `formatCompact`, `formatPrice` (subscript zeros `0.0₅4231`), `formatPct`, `formatBps`, `formatQuote`, `formatChange`, `formatTimeAgo`, `minWithSlippage`, `maxWithSlippage`                            |
| `@degen/sdk/math`               | `math.amm` (`quoteExactIn`, `quoteExactOut`, `quoteRouteExactIn`, `priceImpact`, `addLiquidityShares`, `removeLiquidity`) and `math.curve` (`quoteBuy`, `quoteSell`, `progressBps`, `priceAt`, `mcapAt`, `graduationPreview`) — Go bit-exact |
| `@degen/sdk/registry`           | protobuf registry of every msg (cosmos + `degen.*.v1`) and amino converters for Keplr/Leap (generated from the proto schema)                                                                                                                 |
| `@degen/sdk/msgs`               | typed builders for every Msg of 01 with zod validation: `msgs.launchpad.buy({...})` → `EncodeObject`                                                                                                                                         |
| `@degen/sdk/decode`             | `decodeMsg(any)` → `{typeUrl, title, summary, fields, risk}` for **every** registry type (wallet confirm screens P08, Scan P09)                                                                                                              |
| `@degen/sdk/router`             | `Router.quote({denomIn, denomOut, amount, side, slippageBps, sender})`: curve while the coin is on it, otherwise the best AMM path (direct or via `udegen`, up to 3 hops); returns ready `msgs`                                              |
| `@degen/sdk/client`             | `DegenClient`: CosmJS `StargateClient` + module queries (`getCurve`, `getPool`, `getPoolsByDenom`, `resolveName`, `quoteBuyOnChain`, …), simulate, broadcast                                                                                 |
| `@degen/sdk/tx`                 | `TxManager`: local sequence increment, one retry on `sequence mismatch`, simulate × 1.3 with a per-msg gas cache, inclusion via WS `tx:{hash}` with REST polling fallback, memo tag                                                          |
| `@degen/sdk/errors`             | `humanize(codespace, code, rawLog)` → `{title, hint}` (02 §10), `parseChainError`, `DegenError`, `ApiError`, `TxError`, `WalletError`, `AmountError`, `CryptoError`                                                                          |
| `@degen/sdk/api`                | `DegenApi`: typed REST client of 02 §3 on `@degen/types`, retries 5xx/network errors with backoff, cursor pagination, media upload                                                                                                           |
| `@degen/sdk/ws`                 | `DegenSocket`: 02 §4 — subscriptions, auto-reconnect with re-subscribe, `seq` gap detection → `onGap`, batching (`batchMs`), ping, linger close                                                                                              |
| `@degen/sdk/wallet`             | `connectWallet(kind, opts)` → `Signer` for `degen` (02 §5 provider + discovery events), `keplr`, `leap` (`experimentalSuggestChain`, amino on Ledger) and `local`; `detectWallets()`; `LocalSigner`                                          |
| `@degen/sdk/auth`               | `buildSignInMessage` / `parseSignInMessage` / `checkSignInMessage` (strict 02 §6 template), `signIn(signer, api)`, `signAdr036`, `verifyAdr036` (server-side, no browser APIs)                                                               |
| `@degen/sdk/merkle`             | `leaf`, `buildTree`, `proof`, `verify` (01 §10)                                                                                                                                                                                              |
| `@degen/sdk/names`              | `NameService` (`resolve('anon.degen')`, `reverse(addr)`, LRU cache 60 s), `parseRecipient(input)`, `validateName`, `normalizeName`                                                                                                           |
| `@degen/sdk/links`              | canonical URLs of 02 §8: `links().token(ta).pump`, `.trade`, `.screener`, `.swap`, `.scan`; `links().tx(hash)`, …                                                                                                                            |
| `@degen/sdk/crypto`             | `encryptSecret` / `decryptSecret` / `changePassword`: WebCrypto AES-256-GCM with PBKDF2-SHA256 (600k) or scrypt (N=2^17) — shared by the wallet (P08) and trading wallets (P10)                                                              |
| `@degen/sdk/mock-server` (test) | `startMockServer()` — Indexer API + WS mock on `@degen/types`, for apps until P06 (not published)                                                                                                                                            |

## Examples

All examples run against the network of `getEnv()` (Vite mode or `DEGEN_ENV`, default `local`).

### Connect a wallet

```ts
import { DegenClient, DegenSocket, connectWallet, detectWallets } from '@degen/sdk';

const client = new DegenClient(); // network from @degen/config
const ws = new DegenSocket();
const available = await detectWallets(); // e.g. ['degen', 'keplr']
const signer = await connectWallet(available[0] ?? 'keplr', { client, appId: 'swap', watcher: ws });
const { address, name } = await signer.getAccount();
signer.on('accountChanged', () => location.reload());
```

`keplr`/`leap` call `experimentalSuggestChain` with the chain info of 01 §16 and sign amino on Ledger accounts, direct
otherwise. `local` takes `{ mnemonic }` or `{ privateKey }` (trading wallets, the bot, tests).

### Buy a coin on the curve

```ts
import { Router, denomFromTA, toBase, DENOM } from '@degen/sdk';

const router = new Router(client.routerSource());
const quote = await router.quote({
  denomIn: DENOM.base,
  denomOut: denomFromTA(ta),
  amount: toBase('25', DENOM.exponent), // 25 DEGEN in base units
  side: 'exactIn',
  slippageBps: 100,
  sender: address,
});
// quote.venue === 'curve', quote.expectedOut, quote.minOut, quote.priceImpactBps, quote.completesCurve
const res = await signer.signAndBroadcast(quote.msgs, { gasHint: quote.gasHint });
console.log(res.txHash, res.height);
```

### Swap on a pool

```ts
const quote = await router.quote({
  denomIn: denomFromTA(ta),
  denomOut: DENOM.base,
  amount: 1_000_000_000n,
  side: 'exactIn',
  slippageBps: 50,
  sender: address,
});
// quote.venue === 'amm'; quote.route lists every hop (pool id, amounts, fee)
await signer.signAndBroadcast(quote.msgs);
```

`side: 'exactOut'` quotes the input for a fixed output (`maxIn` caps it). The router never takes more than 3 hops.

### Subscribe to trades

```ts
import { DegenApi, DegenSocket } from '@degen/sdk';

const api = new DegenApi();
const ws = new DegenSocket();
const { items, next } = await api.trades(ta, { limit: 50 }); // newest first, cursor pagination
const unsubscribe = ws.subscribe(
  `trades:${ta}`,
  (trade, { seq }) => render(trade), // trade: Trade from @degen/types
  { onGap: () => api.trades(ta, { limit: 50 }).then((p) => replaceAll(p.items)) }, // seq gap or server restart
);
```

### Sign in with ADR-036

```ts
import { signIn } from '@degen/sdk';

const session = await signIn(signer, api); // nonce → strict message check → signArbitrary → verify
// the API sets the `degen_session` cookie for every subdomain; api.authMe() returns the session
await api.authLogout();
```

`signIn` refuses a message that does not match the 02 §6 template for this address, host and nonce. Servers verify with
`verifyAdr036({ address, pubKey, message, signatureBase64 })` (vectors: `packages/config/vectors/adr036.json`).

### Resolve a name

```ts
import { NameService, fallbackResolver, parseRecipient, toEmojiAddress } from '@degen/sdk';

const names = new NameService(fallbackResolver(api.nameResolver(), client.nameResolver()));
await names.resolve('anon.degen'); // 'maw1…' or null (expired names do not resolve)
await names.reverse(address); // 'anon' or null
await parseRecipient('anon.degen', names); // { kind: 'name', input, name, address }
await parseRecipient(toEmojiAddress(address), names); // { kind: 'emoji', input, address }
```

### Emoji addresses

```ts
import { fromEmojiAddress, parseAccountInput, toEmojiAddress } from '@degen/sdk';

const emoji = toEmojiAddress(address); // 22 emoji: 20 address bytes + 2 checksum (02 §8.1)
fromEmojiAddress(emoji); // the same maw1… address; a typo throws AddressError BAD_CHECKSUM
parseAccountInput(pasted); // maw1… or emoji in, canonical maw1… out (token addresses refused)
```

### Send many txs in a row

```ts
import { LocalSigner, TxManager } from '@degen/sdk';

const tradingWallet = LocalSigner.fromMnemonic(mnemonic); // decrypted in the page, never sent anywhere
const tx = new TxManager({ client, signer: tradingWallet, appId: 'trade', watcher: ws });
for (const quote of quotes) await tx.send(quote.msgs, { waitForInclusion: false }); // local sequence, no mismatch
```

## Mock Indexer API (until P06)

```bash
pnpm --filter @degen/sdk mock            # http://127.0.0.1:8080/v1 + ws://127.0.0.1:8080/v1/ws
pnpm --filter @degen/sdk mock -- --port 8080 --tick 1000 --seed 7 --log
```

The port defaults to the `local` API endpoint of `chain.json`, so apps in `local` mode use it without config. Every
response carries `x-degen-mock: 1`. The server implements every route of 02 §3 (tokens, pulse, trending, trades,
candles, holders, pools, portfolio, NFT, names, explorer, comments, profiles, media, ADR-036 sign-in with a real
signature check) and the WS protocol of 02 §4 with a market simulator (curve buys and sells, graduation, pool swaps,
new launches). In tests:

```ts
import { startMockServer } from '@degen/sdk/mock-server';
const mock = await startMockServer({ seed: 1 });
const api = new DegenApi({ baseUrl: mock.url });
mock.tick(); // one market step, published to WS subscribers
await mock.close();
```

## Bundle size

`pnpm --filter @degen/sdk size` bundles each entry for the browser (esbuild, minified) and gzips it (level 9). The script
fails if `core` exceeds 60 KB gzip (P05 §3). Result of the last run:

| entry    |   minified |     gzip | contents                                                                              |
| -------- | ---------: | -------: | ------------------------------------------------------------------------------------- |
| `core`   |   101.0 KB |  30.6 KB | config, address, emoji, ta, amount, math, merkle, names, links, memo, errors, api, ws |
| `decode` |   864.9 KB | 116.4 KB | decodeMsg for every registry type (protobuf codecs)                                   |
| `msgs`   |   449.8 KB |  93.1 KB | typed msg builders + zod/mini validation                                              |
| `router` |   466.7 KB |  98.8 KB | quotes + msgs                                                                         |
| `auth`   |    77.8 KB |  25.0 KB | ADR-036 sign-in (secp256k1)                                                           |
| `crypto` |    28.0 KB |  10.4 KB | encryptSecret/decryptSecret                                                           |
| `wallet` | 1 902.1 KB | 303.5 KB | wallet adapters + TxManager + CosmJS signing                                          |
| `full`   | 2 450.9 KB | 424.8 KB | everything                                                                            |

## Scripts

| Command                                      | What                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @degen/sdk test`              | unit tests: vectors, amino golden, decode coverage, router, tx, wallet, api, ws, auth                   |
| `pnpm --filter @degen/sdk test:e2e`          | integration against a running localnet (`make -C chain localnet`)                                       |
| `pnpm --filter @degen/sdk build`             | `dist/` (ESM + `.d.ts`) for every entry of `publishConfig.exports`                                      |
| `pnpm --filter @degen/sdk size`              | bundle size report (fails above 60 KB gzip for `core`)                                                  |
| `pnpm --filter @degen/sdk docs`              | Typedoc → `apps/docs/public/reference/sdk` (HTML) and `apps/docs/src/generated/` (JSON)                 |
| `pnpm --filter @degen/sdk mock`              | mock Indexer API + WS                                                                                   |
| `pnpm --filter @degen/sdk wallet-check`      | test page for the manual Keplr/Leap check on `http://localhost:3001/wallet-check.html` (see `SETUP.md`) |
| `pnpm --filter @degen/sdk codegen`           | `src/generated/` from the proto descriptors and `chain/x/*/types/errors.go` (`--check`)                 |
| `pnpm --filter @degen/sdk vectors:adr036`    | rewrite `packages/config/vectors/adr036.json` (`--check` compares)                                      |
| `pnpm --filter @degen/sdk vectors:emoji`     | rewrite `packages/config/vectors/emoji-address.json` (`--check` compares)                               |
| `go test ./app -run TestAminoGolden` (chain) | Go side of the amino golden test; `-update-amino` rewrites `test/fixtures/amino-golden.json`            |

## Environment

The SDK reads no secrets. `.env.example` lists the two switches:

| Variable    | What                                                                  |
| ----------- | --------------------------------------------------------------------- |
| `DEGEN_ENV` | `local` \| `devnet` \| `testnet` in Node (browsers use the Vite mode) |
| `DEGEN_E2E` | `1` runs `test/e2e` against the localnet (REST `:1317`, RPC `:26657`) |

## Tests

- **Vectors** (`packages/config/vectors`): `ta.json`, `amm.json` (94 cases), `launchpad.json` (36 sequences),
  `merkle.json`, `adr036.json` — any difference of one base unit fails.
- **Amino golden** (`test/fixtures/amino-golden.json`, written by the Go test `TestAminoGolden`): for every Msg, three
  fillings; the TS converter must produce the exact `LEGACY_AMINO_JSON` sign bytes the chain verifies.
- **Decode coverage**: every typeUrl of the registry has a decoder, and every builder output decodes.
- **TxManager**: 10 sequential and 10 concurrent sends without inclusion waits, no `sequence mismatch`.
- **e2e on localnet**: create a coin with a vanity TA, buy (SDK quote = chain quote), sell, graduation, swap on the new
  pool, NFT collection → mint → list → buy by another wallet, name registration, amino-only signing.
