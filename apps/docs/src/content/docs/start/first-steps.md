---
title: First steps
description: Claim a name, launch a coin, swap, mint and check it all in the explorer.
---

A short tour that touches every app. Each step is a real transaction on `{{chainId}}`.

## 1. Claim a name

Open [Names]({{url.names}}), search for a name and press **Claim name**. Tick "Set as my primary
name" and every app shows `yourname.{{codename}}` instead of your address.

## 2. Launch or buy a coin

On [Pump]({{url.pump}}) press **Deploy coin**, or buy a coin someone else launched. Coins trade on a
bonding curve until it fills, then graduate into a Swap pool by themselves. How the price moves is
explained in [Pump](/products/pump/).

## 3. Swap

[Swap]({{url.swap}}) trades any pair through constant-product pools, across up to three hops. Set a
slippage limit; the chain refuses a trade that would fill worse.

## 4. Trade fast

[Terminal]({{url.trade}}) trades from a hot trading wallet in your browser, one click per buy. Read
the risks in [Terminal](/products/terminal/) first.

## 5. Mint an NFT

[Market]({{url.nft}}) lists live drops. Mint during an open phase, then list it or make offers.

## 6. Check it in the explorer

[Scan]({{url.scan}}) shows each of these transactions with decoded messages and the app that sent
them: every app tags its transactions with a memo like `{{memoPrefix}}names;v=1`.

## 7. Join the campaign

[Quests]({{url.quests}}) turns these steps into tasks. See [Campaign rules](/testnet/campaign/).
