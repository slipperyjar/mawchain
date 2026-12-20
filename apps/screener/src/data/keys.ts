/** Query keys of the screener's own queries (the shared ones live in `degenKeys`). */
import type { TokenSort } from '@degen/sdk';
import type { Window } from '@degen/types';

export interface ListKey {
  sort: TokenSort;
  window?: Window;
  order?: 'desc' | 'asc';
  status?: 'curve' | 'graduated' | 'all';
}

export const screenerKeys = {
  list: (k: ListKey) =>
    ['screener', 'tokens', k.sort, k.window ?? 'h1', k.order ?? 'desc', k.status ?? 'all'] as const,
  market: () => ['screener', 'market'] as const,
  boosts: (limit: number) => ['screener', 'boosts', limit] as const,
  profile: (ta: string) => ['screener', 'profile', ta] as const,
  pools: (ta: string) => ['screener', 'pools', ta] as const,
  migrated: () => ['screener', 'migrated'] as const,
  watch: (ta: string) => ['degen', 'token', ta] as const,
};
