---
title: REST API
description: Conventions of the Indexer API; the full reference is generated from its OpenAPI document.
---

The Indexer API serves what the chain does not keep: trades, candles, holders, portfolios, NFT
activity, search and profiles. Base URL: `{{api}}`.

The full list of routes with parameters and response schemas is in the
[REST reference](/developers/api/reference/), generated from the API's own OpenAPI document. The
running API also serves it at `{{api}}/openapi.json`.

## Conventions

- **Amounts** are strings of integers in base units: `"1500000"` is 1.5 {{display}}. Decimals come
  from the token registry. There are no floats.
- **Prices and derived values** (market cap, volume, liquidity, PnL) are decimal strings in whole
  {{display}}, up to 18 digits, never in exponent notation.
- **Time** is Unix milliseconds; block height is a number.
- **Pagination** is cursor-based: `?cursor=<opaque>&limit=1..200`, and the response carries the next
  cursor.
- **Errors** carry an HTTP status and `{"error":{"code":"RATE_LIMITED","message":"…"}}`. Codes:
  `BAD_REQUEST`, `NOT_FOUND`, `UNAUTHORIZED`, `FORBIDDEN`, `RATE_LIMITED`, `CONFLICT`, `INTERNAL`.
- **Versions**: every path starts with `/v1`. A breaking change gets `/v2`, and `/v1` stays for 30
  more days.
- **Caching**: public GETs are cacheable for 1–10 seconds; authorized responses are `no-store`.

## Sign-in

Routes under `/v1/me` and posting comments need a session. You get one by signing a text message
with your wallet (ADR-036, no transaction and no fee): `GET /v1/auth/nonce`, sign, then
`POST /v1/auth/verify`. The SDK does all of it in `signIn(signer, api)`.

## Example

```bash
curl -s "{{api}}/status"
curl -s "{{api}}/tokens?limit=5"
```
