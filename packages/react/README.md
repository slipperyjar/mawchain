# @degen/react

React hooks over `@degen/sdk` and TanStack Query v5, with live updates over the Indexer WebSocket (block **P05**).
Hooks only return state: they never draw toasts, modals or links. `@degen/ui` renders everything.

Peer dependencies: `react` 19, `@tanstack/react-query` 5.

## Setup

```tsx
import { DegenProvider } from '@degen/react';

export function App() {
  return (
    <DegenProvider appId="swap" autoConnect>
      <Routes />
    </DegenProvider>
  );
}
```

`DegenProvider` builds one SDK stack per app from the current environment of `@degen/config` (Vite mode): `DegenApi`,
`DegenSocket`, `DegenClient`, `Router`, a cached `NameService` (indexer first, chain as fallback) and a `QueryClient`.

| Prop                            | What                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `appId`                         | app tag of every tx memo `degen:app=<id>;v=1` (02 §1.6)                              |
| `network`                       | env name or a resolved `Network` (default: current env)                              |
| `api`, `ws`, `client`, `router` | pre-built clients (tests, the mock server, SSR)                                      |
| `queryClient`                   | your own `QueryClient`                                                               |
| `signer`                        | start connected with a signer (trading wallet, tests)                                |
| `autoConnect`                   | reconnect the last browser wallet (`degen`, `keplr`, `leap`) on mount; never `local` |

## Hooks

| Hook                                                    | Data                                                                                                 | Live updates                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `useNetworkStatus()`                                    | `NetworkStatus`                                                                                      | WS `status`                                      |
| `useWallet()`                                           | `status`, `account`, `address`, `name`, `balance`, `available`, `connect(kind)`, `disconnect()`      | `accountChanged` of the wallet                   |
| `useBalance(denom?, address?)`, `useBalances(address?)` | base-unit strings from the chain                                                                     | WS `wallet:{addr}`                               |
| `useToken(ta)`, `useTokenStats(ta)`                     | `TokenWithStats`, `TokenStats`                                                                       | WS `token:{ta}`                                  |
| `useTrades(ta, {trader, side, minQuote})`               | `trades`, `loadMore()`, `hasMore` (cursor pages)                                                     | WS `trades:{ta}`, de-duplicated by id            |
| `useCandles(ta, tf)`                                    | `Candle[]`                                                                                           | WS `candles:{ta}:{tf}` (updates the last candle) |
| `useHolders(ta)`, `useTopTraders(ta)`                   | holders, top traders                                                                                 | refetch                                          |
| `usePulse(col, filters)`                                | pulse column (`new`, `stretch`, `migrated`)                                                          | WS `pulse:{col}` (upsert/remove, filtered)       |
| `useTrending(window)`, `usePools(sort)`, `usePool(id)`  | lists and pools                                                                                      | WS `pool:{id}` for `usePool`                     |
| `usePortfolio(addr)`, `useActivity(addr, kind?)`        | portfolio, activity                                                                                  | WS `wallet:{addr}`                               |
| `useQuote(params)`                                      | `quote` (router), `isDebouncing`                                                                     | debounce 250 ms, refresh every 10 s              |
| `useSendTx()`                                           | `send(msgs)`, `status` idle → signing → broadcasting → pending → success \| error, `txHash`, `error` | refetches balances, portfolio, activity          |
| `useSession()`                                          | ADR-036 `signIn()`, `signOut()`, `session`, `matchesWallet`                                          | —                                                |
| `useName(addr)`, `useResolve(input)`                    | primary name, resolved address                                                                       | cache 60 s                                       |
| `useNftCollection(addr)`, `useNftItems(addr, filters)`  | collection, items (cursor pages)                                                                     | WS `nft:{addr}`                                  |
| `useChannel(ch, handler, onGap?)`                       | any WS channel of 02 §4 (`null` pauses)                                                              | `onGap` on a `seq` gap or server restart         |

Query keys live in `degenKeys` so apps can invalidate them.

## Example: buy on the curve

```tsx
import { useQuote, useSendTx, useWallet } from '@degen/react';
import { DENOM, denomFromTA, toBase } from '@degen/sdk';

/** State of a buy form; the component renders it with @degen/ui. */
export function useBuy(ta: string, input: string) {
  const wallet = useWallet();
  const { quote, isDebouncing } = useQuote({
    denomIn: DENOM.base,
    denomOut: denomFromTA(ta),
    amount: input ? toBase(input, DENOM.exponent, { truncate: true }) : '0',
    side: 'exactIn',
    slippageBps: 100,
  });
  const tx = useSendTx();
  const buy = () => (quote ? tx.send(quote.msgs, { gasHint: quote.gasHint }) : undefined);
  // quote.expectedOut, quote.minOut, quote.priceImpactBps, tx.status, tx.txHash
  return {
    quote,
    isDebouncing,
    buy,
    tx,
    canBuy: wallet.status === 'connected' && !!quote && !tx.isBusy,
  };
}
```

## Tests

```bash
pnpm --filter @degen/react test        # jsdom + the SDK mock server (REST + WS)
pnpm --filter @degen/react typecheck
pnpm --filter @degen/react build       # dist/ (ESM + .d.ts)
```

The tests run every hook against `@degen/sdk/mock-server` and check WS updates (trade de-duplication, candle updates,
pulse upsert), the send flow with a local signer, the debounced quote and ADR-036 sign-in. They use the `ws` package as
the WebSocket because jsdom replaces the global `Event` that Node's built-in WebSocket needs.
