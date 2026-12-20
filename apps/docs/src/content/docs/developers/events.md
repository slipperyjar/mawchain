---
title: Module events
description: Typed events of the custom modules, their fields and JSON conventions.
---

Every custom module emits **typed events**. The event type is `{{codename}}.<module>.v1.Event<Name>`,
for example `{{codename}}.launchpad.v1.EventCurveTrade`. Index them from block results
(`/block_results` on the RPC) or subscribe over the RPC WebSocket.

## Conventions

- Attribute values arrive as JSON strings; decode them.
- Amounts are strings of integers in base units. Addresses are bech32 (`{{prefix}}1…`).
- Denoms are always full (`t/{TA}`), and `ta` is repeated as its own field.
- `uint64` values (such as `pool_id`) are strings; `uint32` values (`fee_bps`, `hop`,
  `progress_bps`) are numbers; enums are the proto value names (`TRADE_SIDE_BUY`,
  `POOL_SOURCE_GRADUATION`, `ORIGIN_LAUNCHPAD`); nested messages are objects.
- Balance changes come from the standard bank events `coin_spent` and `coin_received`. Custom events
  carry the meaning: a trade, a listing, a name.

## Events and fields

| Event                                                  | Fields                                                                                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `token.EventTokenCreated`                              | ta, denom, creator, symbol, name, decimals, total_supply, origin, origin_chain, origin_address, metadata, metadata_admin, mint_admin                               |
| `token.EventMetadataUpdated`                           | ta, denom, metadata, by                                                                                                                                            |
| `token.EventAdminRenounced`                            | ta, denom, kind, admin                                                                                                                                             |
| `token.EventTokenMinted`                               | ta, denom, amount, recipient, by, total_supply                                                                                                                     |
| `token.EventTokenBurned`                               | ta, denom, amount, owner, total_supply                                                                                                                             |
| `amm.EventPoolCreated`                                 | pool_id, creator, denom0, denom1, reserve0, reserve1, fee_bps, shares, source, lp_denom                                                                            |
| `amm.EventLiquidityAdded`, `amm.EventLiquidityRemoved` | pool_id, sender, amount0, amount1, shares, reserve0, reserve1                                                                                                      |
| `amm.EventSwap`                                        | pool_id, sender, denom_in, amount_in, denom_out, amount_out, fee_amount, protocol_fee, reserve0, reserve1, hop, route_len                                          |
| `launchpad.EventCurveCreated`                          | ta, denom, creator, v_quote, v_token, r_token, reserved_token                                                                                                      |
| `launchpad.EventCurveTrade`                            | ta, denom, trader, side, token_amount, quote_gross, quote_net, fee_total, fee_protocol, fee_creator, v_quote, v_token, r_quote, r_token, progress_bps              |
| `launchpad.EventGraduated`                             | ta, denom, pool_id, quote_amount, token_amount, lp_burned, graduation_fee                                                                                          |
| `launchpad.EventCreatorFeesClaimed`                    | ta, denom, creator, amount                                                                                                                                         |
| `names.EventNameRegistered`                            | name, owner, expires_at, years, paid, previous_owner (empty on a first registration)                                                                               |
| `names.EventNameRenewed`                               | name, owner, payer, expires_at, years, paid                                                                                                                        |
| `names.EventNameTransferred`                           | name, owner, to, expires_at                                                                                                                                        |
| `names.EventPrimarySet`                                | owner, name (empty means the primary was removed)                                                                                                                  |
| `names.EventRecordsSet`                                | name, owner, records                                                                                                                                               |
| `nftlaunch.EventCollectionCreated`                     | collection, creator, symbol, name, description, image_uri, base_uri, placeholder_uri, max_supply, royalty_bps, royalty_recipient, transferable, admin_mint, phases |
| `nftlaunch.EventPhasesUpdated`                         | collection, phases                                                                                                                                                 |
| `nftlaunch.EventMinted`                                | collection, minter, ids, phase_index, paid, fee                                                                                                                    |
| `nftlaunch.EventAdminMinted`                           | collection, creator, recipients, ids                                                                                                                               |
| `nftlaunch.EventRevealed`                              | collection, base_uri                                                                                                                                               |
| `nftlaunch.EventMetadataFrozen`                        | collection                                                                                                                                                         |
| `nftlaunch.EventProceedsWithdrawn`                     | collection, creator, amount                                                                                                                                        |
| `nftmarket.EventListed`                                | listing_id, collection, nft_id, seller, price, expires_at                                                                                                          |
| `nftmarket.EventListingCancelled`                      | listing_id, collection, nft_id, seller, reason                                                                                                                     |
| `nftmarket.EventSale`                                  | collection, nft_id, seller, buyer, price, royalty, royalty_recipient, fee, listing_id, offer_id, kind, offer_remaining                                             |
| `nftmarket.EventOfferMade`                             | offer_id, kind, collection, nft_id, bidder, price_per_item, quantity, expires_at                                                                                   |
| `nftmarket.EventOfferCancelled`                        | offer_id, kind, collection, nft_id, bidder, refund, reason                                                                                                         |
| `cosmos.nft.v1beta1.EventMint`, `EventSend`            | class_id, id, owner / sender, receiver                                                                                                                             |
| `bridge.*`                                             | chain, origin_tx_id, event_index, outbound_id, ta, amount, recipient or dest_address, votes, threshold                                                             |

In a graduation transaction the order is `EventCurveTrade`, then `amm.EventPoolCreated`, then
`EventGraduated`. Every NFT move into or out of market escrow emits `EventSend`, so an indexer can
track owners from a single event type.
