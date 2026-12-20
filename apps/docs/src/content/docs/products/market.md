---
title: Market
description: NFT collections, mint phases, allowlists, reveals, listings, offers and royalties.
---

[Market]({{url.nft}}) is the NFT launchpad and marketplace (modules `x/nftlaunch` and `x/nftmarket`).

## Collections

- A collection lives at a [Collection Address](/start/addresses/#collection-address) derived from
  the creator and a salt. Max supply is 1 to 100,000.
- Metadata URLs are `https` or `ipfs`. Before the reveal every NFT shows the placeholder; after it,
  each NFT points at `base_uri + id + ".json"`. The creator can reveal again until they **freeze**
  the metadata, which is permanent.
- Some collections are **non-transferable** (campaign badges): they cannot be sent, listed or
  offered on.

## Mint phases

- Up to 10 phases, in time order and not overlapping; only the last may stay open-ended.
- A phase has a price in {{display}}, a per-wallet limit (0 means none) and an optional allowlist.
- 1 to 10 NFTs per mint transaction; ids are issued in order.
- The mint fee goes to the treasury; the rest is held as the collection's proceeds, which the
  creator withdraws.
- Phases can be changed only before the first one starts.

### Allowlists

An allowlist is a Merkle tree of addresses:

```text
leaf = sha256("{{codename}}-allowlist:" + address)
node = sha256(min(a, b) || max(a, b))
```

Leaves are sorted and unique, an odd node is carried up unhashed, and a proof is the list of
siblings from the leaf to the root. The app builds proofs for you; the CLI does too:
`degend q nftlaunch merkle-proof`.

## Listings and offers

- **List** an NFT at a fixed price with an optional expiry (at most 365 days). While listed, the NFT
  sits in escrow with the market module.
- **Buy** up to 20 listings in one atomic sweep with a maximum total.
- **Make offer** on one NFT, or a **collection offer** for up to 100,000 items at a price per item.
  The offered {{display}} sits in escrow until accepted, cancelled or expired.
- Expired listings and offers stop working at once; the chain returns the NFT or the escrow in the
  following blocks.

## Royalties and fees

On every sale, by listing or by offer:

```text
royalty = floor(price × royalty_bps / 10000)      → royalty recipient
fee     = ceil(price × market_fee_bps / 10000)     → treasury
seller  = price − royalty − fee
```

Royalties are capped at 10% and enforced by the chain, so they cannot be skipped. The default market
fee is 2% and the default mint fee is 2.5%; both are module parameters that governance can change.
