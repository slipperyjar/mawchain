---
title: SDK
description: Use @degen/sdk to connect wallets, quote and send trades, read the API and resolve names.
---

`@degen/sdk` is the client layer of every app on the network. It knows the address format, Token
Addresses, every module message, the AMM and bonding-curve maths, the Indexer API and its WebSocket,
wallets and sign-in, so you never deal with Cosmos plumbing directly. It runs the same in the
browser, a browser extension, a Web Worker and Node 22.

The full API is in the [SDK reference (Typedoc)](/reference/sdk/). The package lives in the monorepo
(`packages/sdk`) and is not published to a registry yet; build from the repository.

## Rules the SDK enforces

- **Amounts are base-unit integers**: `bigint` or decimal strings, never `number`. 1 {{display}} is
  `{{unit}}` `{{denom}}`. `toBase('1.5', {{exponent}})` is strict.
- **The chain decides.** The router turns your slippage into `minOut` or `maxIn`; fees are never sent
  by the client.
- **Keys never leave the client.** A local signer keeps the key in the memory of the page or worker
  that created it.
- **Untrusted text** (token names, comments, NFT metadata, name records) goes through `cleanText`
  before display. Render it as text, never as HTML.
- **Every app transaction carries a memo tag** (see [Memo tags](/developers/memo/)); the
  transaction manager adds it from `appId`.

## Entry points

| Import                            | What                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `@degen/sdk/core`                 | Config, addresses, TA, amounts, maths, Merkle, names, links, errors, API and WS clients, without protobuf or CosmJS |
| `@degen/sdk/client`               | `DegenClient`: chain queries, simulate, broadcast                                                                   |
| `@degen/sdk/msgs`                 | Typed, validated builders for every message: `msgs.launchpad.buy({...})`                                            |
| `@degen/sdk/decode`               | `decodeMsg(any)`: a readable title and fields for every message type                                                |
| `@degen/sdk/router`               | Best venue and route for a trade (curve or pools, up to 3 hops) with ready messages                                 |
| `@degen/sdk/tx`                   | `TxManager`: local sequence, retry on sequence mismatch, gas estimate, inclusion tracking                           |
| `@degen/sdk/wallet`               | `connectWallet('degen' \| 'keplr' \| 'leap' \| 'local')` → one `Signer`                                             |
| `@degen/sdk/api`, `@degen/sdk/ws` | Typed Indexer API and WebSocket clients                                                                             |
| `@degen/sdk/names`                | `NameService`, `parseRecipient`, name validation                                                                    |
| `@degen/sdk/errors`               | `humanize(codespace, code)` → readable title and hint                                                               |

## Connect a wallet

```ts
import { DegenClient, DegenSocket, connectWallet, detectWallets } from '@degen/sdk';

const client = new DegenClient(); // network from the config: {{chainId}}
const ws = new DegenSocket();
const available = await detectWallets(); // e.g. ['degen', 'keplr']
const signer = await connectWallet(available[0] ?? 'keplr', { client, appId: 'swap', watcher: ws });
const { address, name } = await signer.getAccount(); // address starts with {{prefix}}1
```

`keplr` and `leap` add the network from the chain info first. `local` takes `{ mnemonic }` or
`{ privateKey }` for bots, scripts and tests.

## Buy a coin on the curve

```ts
import { Router, denomFromTA, toBase, DENOM } from '@degen/sdk';

const router = new Router(client.routerSource());
const quote = await router.quote({
  denomIn: DENOM.base,
  denomOut: denomFromTA(ta),
  amount: toBase('25', DENOM.exponent), // 25 {{display}}
  side: 'exactIn',
  slippageBps: 100,
  sender: address,
});
// quote.venue is 'curve' while the coin is on it, 'amm' after graduation
const res = await signer.signAndBroadcast(quote.msgs, { gasHint: quote.gasHint });
```

## Read history and subscribe

```ts
import { DegenApi, DegenSocket } from '@degen/sdk';

const api = new DegenApi(); // {{api}}
const ws = new DegenSocket(); // {{apiWs}}
const { items } = await api.trades(ta, { limit: 50 });
const unsubscribe = ws.subscribe(`trades:${ta}`, (trade) => render(trade), {
  onGap: () => api.trades(ta, { limit: 50 }).then((p) => replaceAll(p.items)),
});
```

## Resolve a name

```ts
import { NameService, fallbackResolver, parseRecipient } from '@degen/sdk';

const names = new NameService(fallbackResolver(api.nameResolver(), client.nameResolver()));
await names.resolve('anon.{{codename}}'); // '{{prefix}}1…' or null
await parseRecipient('anon.{{codename}}', names); // { kind: 'name', name, address }
```

## Errors

Chain errors come back as `TxError` with a readable `title` and `hint`:

| Chain error                                | Title                  | Hint                                 |
| ------------------------------------------ | ---------------------- | ------------------------------------ |
| `launchpad:ErrSlippage`, `amm:ErrSlippage` | Price moved            | Increase slippage or retry           |
| `launchpad:ErrCurveComplete`               | Coin graduated         | Trading moved to Swap pool           |
| insufficient funds                         | Not enough {{display}} | Get test {{display}} from the faucet |
| account sequence mismatch                  | Out of sync            | The SDK resends once by itself       |
| `names:ErrNameTaken`                       | Name taken             | —                                    |
| `nftlaunch:ErrSoldOut`                     | Sold out               | Look for it on the market            |
| `bridge:ErrBridgePaused`                   | Bridge paused          | Check the status page                |

Use `humanize(codespace, code, rawLog)` to map any `codespace:code` pair yourself.
