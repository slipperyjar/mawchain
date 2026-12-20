---
title: What this network is
description: A layer-1 testnet built for trenchers, with its own address format and a full set of apps around it.
---

{{name}} is a layer-1 **testnet** for trenchers: people who launch, snipe and trade memecoins.
It runs on the Cosmos SDK with CometBFT consensus, blocks land about once per second, and every
address starts with `{{prefix}}1`. Around the chain sits a full set of apps that share one wallet,
one SDK and one indexer.

:::caution[Testnet]
Tokens on this network have no value. The native coin {{display}} comes from the faucet for free.
Nothing here is financial advice, and campaign points carry no promised value.
:::

## The network at a glance

|                   |                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| Chain ID          | `{{chainId}}`                                                                                   |
| Address prefix    | `{{prefix}}1…` (validators `{{valoperPrefix}}1…`)                                               |
| Native coin       | {{display}}, base unit `{{denom}}`, {{exponent}} decimals: 1 {{display}} = {{unit}} `{{denom}}` |
| Key type          | secp256k1, HD path `{{hdPath}}`                                                                 |
| Minimum gas price | `{{gasPrice}}`                                                                                  |
| Block time        | about 1 second                                                                                  |

All endpoints are listed on [Endpoints](/developers/endpoints/).

## The apps

| App                          | What it does                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| [Wallet]({{url.wallet}})     | Holds your keys in the browser, shows every message in plain words before you sign |
| [Faucet]({{url.faucet}})     | Free test {{display}} for your address                                             |
| [Pump]({{url.pump}})         | Launch a coin on a bonding curve; it graduates into a pool by itself               |
| [Swap]({{url.swap}})         | Constant-product pools, multi-hop routes, liquidity                                |
| [Terminal]({{url.trade}})    | Fast trading from hot trading wallets, Pulse columns, hotkeys                      |
| [Screener]({{url.screener}}) | Trending tokens, risk flags, boosts                                                |
| [Market]({{url.nft}})        | NFT drops with mint phases, listings, offers, royalties                            |
| [Bridge]({{url.bridge}})     | Test assets in and out of Solana devnet and Base Sepolia                           |
| [Names]({{url.names}})       | `.{{codename}}` names shown instead of addresses                                   |
| [Scan]({{url.scan}})         | Blocks, transactions, tokens, validators                                           |
| [Quests]({{url.quests}})     | The testnet campaign                                                               |

## Where to go next

1. [Read how addresses work](/start/addresses/): accounts, token addresses and names look different on purpose.
2. [Set up a wallet](/start/wallet/).
3. [Get test {{display}}](/start/faucet/).
4. [Take your first steps](/start/first-steps/).
