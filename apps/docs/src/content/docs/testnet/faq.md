---
title: FAQ
description: Short answers to the questions people ask most.
---

## Is {{display}} worth anything?

No. It is a test coin from the [Faucet]({{url.faucet}}). Anyone selling it is running a scam.

## Will points turn into a token?

Points have no promised value and are not a token. See [Campaign rules](/testnet/campaign/).

## Why is my address longer than my friend's?

It probably is not an address but a [Token Address](/start/addresses/#token-address-ta): token and
collection addresses are 32 bytes, wallets are 20.

## My transaction failed with "Price moved".

The price changed between your quote and inclusion by more than your slippage limit. Retry, or raise
the slippage in the trade settings.

## My coin disappeared from Pump.

It probably graduated. Trading moved to a [Swap](/products/swap/) pool; the coin page on Pump links
to it.

## Can I get my name back after it expired?

During the grace period, yes: only you can renew it. After grace anyone can claim it. See
[Names](/products/names/#expiry-and-grace).

## The faucet refused me.

It limits claims per address and per person; the page shows when you can claim next.

## Can I use my main seed phrase?

Do not. Use a separate seed phrase for the testnet; see [Set up a wallet](/start/wallet/).

## How do I run a validator?

Follow [Run a validator](/validators/run-a-validator/). It takes a server, a few minutes with the
installer and some test {{display}} from the faucet.

## Where is the API documentation?

[REST API](/developers/api/), [WebSocket](/developers/websocket/) and the
[SDK](/developers/sdk/).
