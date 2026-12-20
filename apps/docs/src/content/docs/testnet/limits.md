---
title: Known limits
description: What this testnet is not, its known limitations and honest disclaimers.
---

{{name}} is a testnet. It is built to be broken, reset and improved.

## Disclaimers

- **Tokens have no value.** {{display}} and every coin, LP share, wrapped asset and NFT on this
  network are test assets. They cannot be bought or sold for money, and nobody may sell them to you.
- **Not financial advice.** Nothing in these docs or the apps recommends buying anything.
- **Points carry no promised value.** See [Campaign rules](/testnet/campaign/).
- **USD figures are simulated.** Where an app shows a dollar value, it carries a `SIM` badge and uses
  a fixed synthetic rate.

## Known limitations

- **Resets.** The chain may be restarted from a new genesis. Balances, names, coins and NFTs do not
  carry over unless an announcement says so.
- **Temporary coin type.** Keys derive with coin type {{coinType}} until the network's own coin type
  is fixed before the public testnet. After that, seed phrases give new addresses.
- **Federated bridge.** The [Bridge](/products/bridge/) trusts a small set of attesters run by the
  operators. Bridge test assets only.
- **Hot trading wallets.** [Terminal](/products/terminal/) keys live in your browser and sign without
  a popup.
- **Indexer lag.** History, charts and stats come from the indexer and can trail the chain by a few
  seconds. Balances and quotes in transactions always come from the chain itself.
- **Parameters change.** Fees, curve settings and limits are governance parameters. The live values
  are shown next to the defaults on [Pump](/products/pump/), [Swap](/products/swap/) and
  [Names](/products/names/).
- **Rate limits.** Public endpoints are rate-limited per IP; heavy users should run their own node.

## Reporting problems

Report bugs and security issues privately to the operators through the channels listed on the
[Hub]({{url.hub}}). Never post a seed phrase or private key anywhere, including in a bug report.
