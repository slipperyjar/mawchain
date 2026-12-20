/**
 * `@degen/sdk/core`: the browser-light part of the SDK, without CosmJS signing, protobuf codecs or
 * zod. Enough for read-only apps (screener, explorer lists, hub): network config, addresses and
 * TAs, amounts and formatting, chain math, merkle, names, links, memos, errors, the Indexer API and
 * WS clients. Its gzip size is checked by `pnpm --filter @degen/sdk size` (budget 60 KB).
 */
export * from './config.ts';
export * from './address.ts';
export * from './emoji.ts';
export * from './ta.ts';
export * from './amount/index.ts';
export * as math from './math/index.ts';
export type {
  AmountLike,
  CurveParams,
  CurveState,
  CurveFeeParams,
  BuyQuote,
  SellQuote,
  GraduationPreview,
  SwapQuote,
  RouteQuote,
  HopPool,
} from './math/index.ts';
export * from './merkle.ts';
export * from './names.ts';
export * from './links.ts';
export * from './memo.ts';
export * from './text.ts';
export * from './errors.ts';
export * from './bytes.ts';
export * from './http.ts';
export * from './api.ts';
export * from './ws.ts';
export type { EncodeObject, Coin, StdFee } from './types.ts';
