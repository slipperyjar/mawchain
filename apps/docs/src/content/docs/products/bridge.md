---
title: Bridge
description: The federated testnet bridge to Solana devnet and Base Sepolia, its limits and risks.
---

[Bridge]({{url.bridge}}) moves test assets between {{name}} and Solana devnet or Base Sepolia
(module `x/bridge`).

:::caution[Federated, testnet only]
The bridge is a **federated** lock-and-mint bridge: a small set of attesters, all run by the network
operators, confirms every transfer. It is built for testing and does not offer the security of a
production bridge. Bridge test assets only.
:::

## How a transfer works

**In** (a deposit on the external network, a mint here):

1. You deposit into the bridge contract or program on the external network.
2. Each attester watches that network and, after the required confirmations, votes on {{name}}.
3. Once the threshold of identical votes is reached (2 of 3 by default), the wrapped token is minted
   to your `{{prefix}}1…` address. A deposit can never be minted twice.

**Out** (a burn here, a release there):

1. You send `MsgBridgeOut`: the wrapped token is burned and an outbound request is created.
2. Attesters sign the release with their external keys and publish the signatures on chain.
3. Any relayer submits the threshold of signatures to the external network, which releases the asset.

Wrapped tokens have a [Token Address](/start/addresses/#token-address-ta) derived from the origin
chain and asset, so one origin asset always maps to one TA.

## Limits

Each asset has:

- a minimum amount and a maximum per transaction;
- a daily limit over a rolling 24-hour window.

The bridge page shows the remaining daily allowance before you send. The operators can **pause** the
bridge at any time; while paused, transfers wait and the app shows a banner.

## Risks

- The attesters are trusted. If enough of them failed or misbehaved, transfers could stall or be
  wrong. This is acceptable for a testnet and only for test assets.
- Transfers take as long as the external network's confirmations plus the attester round.
- Only bridge assets listed in the app. Anything sent to the bridge outside the app may be lost.
