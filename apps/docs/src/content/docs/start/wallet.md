---
title: Set up a wallet
description: The network wallet in the browser, or a third-party Cosmos wallet with the network added.
---

Your keys stay in your browser. No app on this network ever sends a key to a server.

## {{short}} Wallet

The [Wallet app]({{url.wallet}}) creates or imports a seed phrase and keeps it encrypted in the
browser. It decodes every message into plain words before you sign: "Buy 1.5M TRENCH on the curve for
120 {{display}}" instead of raw JSON. A message it does not recognise is shown with a red
"Unknown message" warning.

1. Open the [Wallet]({{url.wallet}}) and choose **Create wallet**.
2. Write the seed phrase down offline. Never paste it into a chat, a form or a support ticket.
3. Set a password. It encrypts the key on this device only.
4. Copy your address: it starts with `{{prefix}}1`.

Apps find the wallet through the `window.degen` provider (see [Wallet provider](/developers/provider/)).

## Keplr or Leap

Both work through the same SDK adapter. The first time you connect, the app asks the wallet to add
the network from the chain info at `{{chainInfo}}`. To add it by hand, follow
[Add the network to a wallet](/developers/add-network/).

:::caution
Until the network's own coin type is fixed, third-party wallets derive keys with coin type
{{coinType}}. Use a fresh seed phrase for the testnet, not one that holds anything elsewhere.
:::

## Seed phrase rules

- One seed phrase per purpose. A testnet phrase is a testnet phrase.
- Store it offline: paper or a password manager.
- A seed phrase or private key that was ever shown in a chat or a screenshot is burned: create a new
  one and move what you need.
