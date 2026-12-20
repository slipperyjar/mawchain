---
title: Memo tags
description: How apps tag their transactions, and the extra keys the indexer reads.
---

Every transaction sent by a network app carries the memo:

```text
{{memoPrefix}}<id>;v=1
```

Allowed ids: `wallet`, `swap`, `pump`, `trade`, `screener`, `nft`, `bridge`, `names`, `faucet`,
`quests`, `bot`. The indexer stores the app with every trade and activity row, and Scan shows it.

## Extra keys

After `v=1`, more `;key=value` pairs may follow:

| Key          | Set by       | Meaning                                                                               |
| ------------ | ------------ | ------------------------------------------------------------------------------------- |
| `boost=<ta>` | Screener     | The transaction is a boost of that token (see [Screener](/products/screener/#boosts)) |
| `ref=<code>` | Telegram bot | Referral code of the user who brought the trader                                      |

## A user memo

If the user adds their own memo, it goes after `|`:

```text
{{memoPrefix}}wallet;v=1 | thanks for the coffee
```

## In your own app

The SDK adds the tag from `appId`; you do not build it by hand:

```ts
const signer = await connectWallet('degen', { client, appId: 'swap' });
await signer.signAndBroadcast(msgs); // memo: {{memoPrefix}}swap;v=1
```

Third-party apps should not reuse the ids above. Leave the memo empty, or use your own text that
does not start with `{{memoPrefix}}`.
