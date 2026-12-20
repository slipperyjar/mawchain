/**
 * Query keys of every @degen/react hook. Use them to invalidate or prefetch from app code:
 * `queryClient.invalidateQueries({ queryKey: degenKeys.portfolio(addr) })`.
 */
import type { PageQuery, PulseFilters, NftItemSort, QuoteParams, TokenSort } from '@degen/sdk';
import type { ActivityKind, PulseColumn, Timeframe, Window } from '@degen/types';

const ROOT = 'degen' as const;

export const degenKeys = {
  all: [ROOT] as const,
  status: () => [ROOT, 'status'] as const,
  balance: (address: string, denom: string) => [ROOT, 'balance', address, denom] as const,
  balances: (address: string) => [ROOT, 'balances', address] as const,
  balancesOf: (address: string) => [ROOT, 'balance', address] as const,
  tokens: (p: { sort?: TokenSort; status?: string } = {}) => [ROOT, 'tokens', p] as const,
  token: (ta: string) => [ROOT, 'token', ta] as const,
  trades: (ta: string, f: Record<string, unknown> = {}) => [ROOT, 'trades', ta, f] as const,
  candles: (ta: string, tf: Timeframe) => [ROOT, 'candles', ta, tf] as const,
  holders: (ta: string, limit: number) => [ROOT, 'holders', ta, limit] as const,
  topTraders: (ta: string, limit: number) => [ROOT, 'topTraders', ta, limit] as const,
  pulse: (col: PulseColumn, f: PulseFilters = {}) => [ROOT, 'pulse', col, f] as const,
  trending: (w: Window, limit?: number) => [ROOT, 'trending', w, limit ?? null] as const,
  pools: (sort?: string) => [ROOT, 'pools', sort ?? 'tvl'] as const,
  pool: (id: number) => [ROOT, 'pool', id] as const,
  portfolio: (address: string) => [ROOT, 'portfolio', address] as const,
  activity: (address: string, kind?: ActivityKind | readonly ActivityKind[]) =>
    [
      ROOT,
      'activity',
      address,
      typeof kind === 'string' ? kind : (kind?.join(',') ?? null),
    ] as const,
  activityOf: (address: string) => [ROOT, 'activity', address] as const,
  quote: (p: Omit<QuoteParams, 'amount'> & { amount: string }) => [ROOT, 'quote', p] as const,
  session: () => [ROOT, 'session'] as const,
  name: (address: string) => [ROOT, 'name', address] as const,
  resolve: (name: string) => [ROOT, 'resolve', name] as const,
  nftCollection: (address: string) => [ROOT, 'nftCollection', address] as const,
  nftItems: (
    address: string,
    f: {
      listed?: boolean;
      sort?: NftItemSort;
      traits?: Record<string, string[]>;
      limit?: PageQuery['limit'];
    } = {},
  ) => [ROOT, 'nftItems', address, f] as const,
  nftItemsOf: (address: string) => [ROOT, 'nftItems', address] as const,
};
