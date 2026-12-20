---
title: Screener
description: How market metrics, risk flags, trending and boosts are computed.
---

[Screener]({{url.screener}}) ranks tokens and flags risky launches. All numbers come from the
indexer and follow the same rules in every app.

## Market metrics

| Metric      | Rule                                                                                                                                                     |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trade price | On the curve: `quote_net / token_amount`; in a pool: from the swap event. A multi-hop swap counts as a trade of the token on the hop against {{display}} |
| Side        | A buy means the trader received the token                                                                                                                |
| Market cap  | price × total supply, minus burned tokens                                                                                                                |
| Liquidity   | On the curve: collected {{display}} (`r_quote`); in pools: 2 × the {{display}} reserve of the token's pools                                              |
| Holders     | Addresses with a balance above zero, module accounts excluded                                                                                            |
| Windows     | Rolling 5 minutes, 1, 6 and 24 hours. Change is measured from the first trade of the window, or the last price before it                                 |

Prices and values are expressed in {{display}}. A USD figure, where shown, carries a `SIM` badge: it is
a fixed synthetic rate, not a market price.

## Risk flags

| Flag       | Meaning                                                              |
| ---------- | -------------------------------------------------------------------- |
| Creator %  | Share of supply held by the creator                                  |
| Top 10 %   | Share held by the 10 largest holders, module accounts excluded       |
| Snipers    | Buyers in the first 2 blocks after creation, the creator excluded    |
| Insiders % | Share held by addresses first funded by the creator                  |
| Bundle %   | Buys in the creation block from addresses with a common first funder |
| Dev sold   | The creator has sold                                                 |

High numbers do not prove a scam, and low numbers do not prove a token is clean. They show where to look.

## Trending

```text
score = 0.35·log1p(volume_h1) + 0.25·log1p(txns_h1) + 0.25·log1p(makers_h1)
      + 0.15·clamp(change_h1, −50, 200) / 100 − age_penalty
```

The weights are tuned by the operators. Hidden tokens are excluded.

## PnL

Average cost basis in {{display}}: a buy adds to the cost basis, a sell realises PnL in proportion.
Tokens received by transfer, without a trade, count at zero cost and are marked `transfer_in`.

## Boosts

A boost is a testnet mechanic: a `MsgFundCommunityPool` with the memo
`{{memoPrefix}}screener;v=1;boost=<ta>`. The boost score is the sum of boosts in whole
{{display}}, each decaying linearly to zero over 24 hours; boosts older than 30 days are ignored.
Boosts do not affect trending or Pulse, and a boosted token is no better than any other.
