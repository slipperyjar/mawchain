---
title: Transaction examples
description: Common transactions with the degend CLI and with @degen/sdk.
---

Every example targets `{{chainId}}`. Amounts are base units: 1 {{display}} = `{{unit}}{{denom}}`.

## CLI setup

```bash
degend config set client chain-id {{chainId}}
degend config set client node {{rpc}}
degend keys add me            # writes the key to your local keyring; note the mnemonic offline
```

Add `--from me --gas auto --gas-adjustment 1.5 --gas-prices {{gasPrice}}` to every `tx` command
below.

## Send {{display}}

```bash
degend tx bank send me {{prefix}}1<recipient> 5000000{{denom}}   # 5 {{display}}
```

## Buy and sell on a curve

```bash
degend q launchpad quote-buy <ta> 25000000                     # what 25 {{display}} buys
degend tx launchpad buy <ta> 25000000 <min-tokens-out>
degend q launchpad quote-sell <ta> 1000000000
degend tx launchpad sell <ta> 1000000000 <min-quote-out>
```

`min-tokens-out` and `min-quote-out` are your slippage limits: take the quote and subtract your
tolerance. The chain refuses the trade if it would fill worse.

## Swap through pools

```bash
degend q amm quote-in {{denom}} 25000000 <pool-id>
degend tx amm swap-in 25000000{{denom}} <min-amount-out> --route <pool-id>:t/<ta>
```

A route lists `pool-id:denom-out` per hop, separated by commas, up to the AMM's `max_hops`.

## Names

```bash
degend q names price anon 2                 # price for 2 years and availability
degend tx names register anon 2
degend tx names set-primary anon
degend tx names set-records anon --x https://x.com/anon --text "gm"
degend q names resolve anon.{{codename}}
```

## The same with the SDK

```ts
import { msgs, toBase, DENOM } from '@degen/sdk';

// buy on the curve with your own limit
const buy = msgs.launchpad.buy({
  buyer: address,
  ta,
  quoteIn: toBase('25', DENOM.exponent),
  minTokensOut: '1000000000',
});

// register a name and make it primary in one transaction
const claim = [
  msgs.names.register({ owner: address, name: 'anon', years: 2 }),
  msgs.names.setPrimary({ owner: address, name: 'anon' }),
];

await signer.signAndBroadcast([buy]);
await signer.signAndBroadcast(claim);
```

The builders validate every field the way the chain does and throw a `ValidationError` before
anything is signed. For trades prefer the `Router`: it picks curve or pools and computes the limits
from your slippage.
