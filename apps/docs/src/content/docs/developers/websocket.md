---
title: WebSocket
description: Live channels of the Indexer API, the protocol and its limits.
---

Endpoint: `{{apiWs}}`. The SDK's `DegenSocket` handles everything on this page, including
reconnects.

## Protocol

```jsonc
// client → server
{ "op": "sub",   "ch": "trades:{{prefix}}1…" }
{ "op": "unsub", "ch": "trades:{{prefix}}1…" }
{ "op": "ping" }
// server → client
{ "ch": "trades:{{prefix}}1…", "seq": 1042, "ts": 1765190000000, "data": { } }
{ "op": "pong" }
{ "op": "error", "code": "TOO_MANY_SUBS", "message": "…" }
```

- `seq` grows by one per message within a channel. On a gap, fetch the missing range over REST.
- `tx:{hash}`: if the transaction is already indexed when you subscribe, the server answers at once,
  so a confirmation is never missed.

## Channels

| Channel                                        | Data                               | Rate                             |
| ---------------------------------------------- | ---------------------------------- | -------------------------------- |
| `status`                                       | `NetworkStatus`                    | every 2 s                        |
| `blocks`                                       | `BlockSummary`                     | every block                      |
| `tokens:new`                                   | `TokenWithStats`                   | on creation                      |
| `token:{ta}`                                   | `TokenStats`                       | at most once per second          |
| `trades:{ta}`                                  | `Trade`                            | every trade                      |
| `candles:{ta}:{tf}`                            | `Candle` (current)                 | on change, at most 4 per second  |
| `pulse:new`, `pulse:stretch`, `pulse:migrated` | `{op: 'upsert' \| 'remove', item}` | 250 ms batches                   |
| `wallet:{addr}`                                | `Activity`                         | every transaction of the address |
| `trades:wallet:{addr}`                         | `Trade`                            | every trade of the address       |
| `pool:{id}`                                    | `Pool`                             | on change                        |
| `nft:{collection}`                             | `NftActivity`                      | every NFT event                  |
| `tx:{hash}`                                    | `{hash, height, code}`             | once, at inclusion               |

The data types are the DTOs of the REST API; see the [REST reference](/developers/api/reference/).

## Limits

- 200 subscriptions per connection, 50 connections per IP.
- The server pings every 20 s and closes a connection after 45 s of silence.
- Client messages are at most 4 KB; a client that falls more than 4 MB behind is closed with code 1013.
- Browser connections must come from an allowed origin; servers and bots without an `Origin` header
  are allowed.
