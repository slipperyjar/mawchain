---
title: Addresses, tokens and names
description: Accounts, emoji addresses, token addresses (TA), collection addresses and names, and how to tell them apart.
---

Everything on {{name}} uses one bech32 prefix, `{{prefix}}`. The length of an address tells you
what it points at.

| Kind               | Bytes | Looks like                    | Used for                                              |
| ------------------ | ----- | ----------------------------- | ----------------------------------------------------- |
| Account            | 20    | `{{prefix}}1` + 38 characters | wallets, module accounts                              |
| Token Address (TA) | 32    | `{{prefix}}1` + 58 characters | every fungible token except {{display}} and LP shares |
| Collection Address | 32    | `{{prefix}}1` + 58 characters | NFT collections (the x/nft class id)                  |
| Validator operator | 20    | `{{valoperPrefix}}1…`         | staking                                               |
| Name               | —     | `anon.{{codename}}`           | a readable alias of an account                        |
| Emoji address      | 20    | 22 emoji                      | the same account written in emoji                     |

## Accounts

A standard Cosmos SDK address: `ripemd160(sha256(pubkey))` of a secp256k1 key, encoded with the
prefix `{{prefix}}`. Keys come from a BIP39 seed phrase along the path `{{hdPath}}`.

The coin type in that path ({{coinType}}) is marked `{{coinTypeStatus}}`: the network gets its own
coin type before the public testnet, and from then on the same seed phrase gives **different
addresses** here than on other Cosmos networks.

## Emoji addresses

Every account also has an emoji address: its 20 bytes written as 20 emoji from a fixed set of 256,
followed by 2 checksum emoji. The wallet's Receive screen and the address page in Scan show it with
its own copy button.

Paste an emoji address into any field that takes a wallet address (send, faucet, Scan search,
bridge deposits, name transfers) and the app turns it back into `{{prefix}}1…` and shows that
address before anything is signed. A typo, or an emoji address from another network, fails the
checksum and is refused.

It is only another way to write the same address: the chain, transactions and the API use
`{{prefix}}1…` alone. Token addresses, collections and validators have no emoji form. Emoji look
different on each phone and computer; what counts is which emoji they are, not how they are drawn.

## Token Address (TA)

The TA is the network's contract address for a token. It is 32 bytes, so it is visibly longer than
an account and a wallet can tell the two apart.

```text
TA_bytes = sha256("{{codename}}:ta:v1" || creator_address_bytes(20) || salt(32))
TA       = bech32("{{prefix}}", TA_bytes)
denom    = "t/" + TA
```

- The creator picks the salt; the chain refuses a TA that already exists.
- Coins launched on Pump must end with the vanity suffix set in the launchpad parameters
  (`{{taSuffix}}` by default). The app grinds salts in a Web Worker, which takes under a second.
- Bridged tokens get a deterministic salt from the origin chain and address, so one origin asset
  always maps to one TA.
- The bank denom of a token is `t/{TA}`. Explorers and wallets show the symbol from on-chain
  metadata.

Sending coins **to** a TA is refused by the chain: a TA is not an account.

## Collection Address

NFT collections use the same construction with the domain `{{codename}}:coll:v1`. NFT ids are
decimal numbers from `1` to the collection's max supply.

## Names

A name like `anon.{{codename}}` points at an account. Apps show the owner's **primary name** in
place of the address, and you can type a name wherever an address is expected. Names are
registered for 1 to 5 years in the [Names app]({{url.names}}); see [Names](/products/names/).

:::tip
When a name and an address disagree, the address wins. Apps always let you see the full address
behind a name before you send anything.
:::
