/**
 * `@degen/react`: React hooks over `@degen/sdk` and TanStack Query with WebSocket invalidation (P05 §2).
 * Wrap the app in `<DegenProvider appId="pump">`; hooks return state only, `@degen/ui` draws it.
 */
export { DegenProvider, useDegen, useWalletState, WalletStore } from './context.tsx';
export type {
  DegenProviderProps,
  DegenContextValue,
  WalletState,
  WalletStatus,
} from './context.tsx';
export { degenKeys } from './keys.ts';
export { useChannel } from './useChannel.ts';
export { useDebounced } from './useDebounced.ts';
export { useNetworkStatus } from './hooks/network.ts';
export { useWallet, useBalance, useBalances } from './hooks/wallet.ts';
export { useName, useResolve } from './hooks/names.ts';
export {
  useToken,
  useTokenStats,
  useTrades,
  useCandles,
  useHolders,
  useTopTraders,
  type TradeFilters,
} from './hooks/tokens.ts';
export {
  usePulse,
  useTrending,
  usePools,
  usePool,
  usePortfolio,
  useActivity,
  matchesPulseFilters,
} from './hooks/market.ts';
export { useQuote, QUOTE_DEBOUNCE_MS } from './hooks/quote.ts';
export { useSendTx, type SendTxStatus, type SendTxState } from './hooks/tx.ts';
export { useSession } from './hooks/session.ts';
export { useNftCollection, useNftItems, type NftItemFilters } from './hooks/nft.ts';
