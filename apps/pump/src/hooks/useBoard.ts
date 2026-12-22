/**
 * Board data (P11 §1): Trending (`/trending?window=h1`, curve only), New (`/tokens?sort=new` +
 * WS `tokens:new`, batched 250 ms, new coins on top), About to graduate (`/pulse?col=stretch`),
 * Graduated (`/pulse?col=migrated`), and the coin closest to graduation.
 */
import { matchesPulseFilters, useChannel, useDegen, usePulse, useTrending } from '@degen/react';
import type { PulseFilters } from '@degen/sdk';
import type { Page, TokenWithStats } from '@degen/types';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { Batcher } from '../lib/live';
import type { BoardFilters } from '../state/settings';

export type BoardTab = 'trending' | 'new' | 'stretch' | 'migrated';
export const BOARD_TABS: readonly BoardTab[] = ['trending', 'new', 'stretch', 'migrated'];
const NEW_PAGE = 60;
const KING_WINDOW_MS = 6 * 60 * 60 * 1000;

export function toPulseFilters(f: BoardFilters): PulseFilters {
  return {
    ...(f.minMcap ? { minMcap: f.minMcap } : {}),
    ...(f.socials ? { hasSocials: true } : {}),
  };
}

/** Board-side filters: the pulse ones plus moderation and the user's own NSFW reports. */
export function visibleOnBoard(
  t: TokenWithStats,
  f: BoardFilters,
  reportedNsfw: ReadonlySet<string>,
): boolean {
  if (t.hidden) return false;
  if (f.hideNsfw && ((t.nsfwReports ?? 0) > 0 || (t.ta !== null && reportedNsfw.has(t.ta)))) {
    return false;
  }
  return matchesPulseFilters(t, toPulseFilters(f));
}

const newKey = ['pump', 'board', 'new'] as const;

/** New coins: cursor pages of `/tokens?sort=new&status=curve` plus live `tokens:new`. */
function useNewTokens(enabled: boolean) {
  const { api } = useDegen();
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: newKey,
    queryFn: ({ pageParam, signal }) =>
      api.tokens({ sort: 'new', status: 'curve', cursor: pageParam, limit: NEW_PAGE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled,
  });
  const batcher = useRef<Batcher<TokenWithStats> | null>(null);
  useEffect(() => {
    const b = new Batcher<TokenWithStats>((items) => {
      qc.setQueryData<InfiniteData<Page<TokenWithStats>, string | null>>(newKey, (prev) => {
        if (!prev) return prev;
        const known = new Set(prev.pages.flatMap((p) => p.items.map((t) => t.ta)));
        const fresh = items.filter((t) => !known.has(t.ta)).reverse();
        if (fresh.length === 0) return prev;
        const [first, ...rest] = prev.pages;
        if (!first) return prev;
        return { ...prev, pages: [{ ...first, items: [...fresh, ...first.items] }, ...rest] };
      });
    });
    batcher.current = b;
    return () => b.dispose();
  }, [qc]);
  useChannel(
    enabled ? 'tokens:new' : null,
    (t) => batcher.current?.push(t),
    () => void qc.invalidateQueries({ queryKey: newKey }),
  );
  const tokens = useMemo(() => {
    const seen = new Set<string | null>();
    return (query.data?.pages ?? [])
      .flatMap((p) => p.items)
      .filter((t) => (seen.has(t.ta) ? false : (seen.add(t.ta), true)));
  }, [query.data]);
  return { ...query, tokens };
}

export interface BoardList {
  tokens: TokenWithStats[];
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
  loadMore?: () => void;
  hasMore: boolean;
}

export function useBoardList(
  tab: BoardTab,
  filters: BoardFilters,
  reportedNsfw: ReadonlySet<string>,
): BoardList {
  const pulseFilters = toPulseFilters(filters);
  const trending = useTrending('h1', 100);
  const fresh = useNewTokens(tab === 'new');
  const stretch = usePulse('stretch', pulseFilters);
  const migrated = usePulse('migrated', pulseFilters);
  const pick = {
    trending: {
      tokens: trending.tokens.filter((t) => t.status === 'curve'),
      q: trending,
      more: undefined,
    },
    new: { tokens: fresh.tokens, q: fresh, more: fresh },
    stretch: { tokens: stretch.tokens, q: stretch, more: undefined },
    migrated: { tokens: migrated.tokens, q: migrated, more: undefined },
  }[tab];
  const tokens = useMemo(
    () => pick.tokens.filter((t) => visibleOnBoard(t, filters, reportedNsfw)),
    [pick.tokens, filters, reportedNsfw],
  );
  return {
    tokens,
    isLoading: pick.q.isLoading,
    error: (pick.q.error as Error | null) ?? null,
    refetch: () => void pick.q.refetch(),
    loadMore: pick.more?.hasNextPage ? () => void pick.more?.fetchNextPage() : undefined,
    hasMore: !!pick.more?.hasNextPage,
  };
}

/**
 * Closest to graduation: the coin on its curve with the highest progress among the ones that traded
 * (or launched) in the last 6 hours. Candidates: trending h6 and the final-stretch column.
 */
export function pickKing(
  candidates: readonly TokenWithStats[],
  now: number,
  filters: BoardFilters,
  reportedNsfw: ReadonlySet<string>,
): TokenWithStats | null {
  let best: TokenWithStats | null = null;
  for (const t of candidates) {
    const c = t.stats.curve;
    if (t.status !== 'curve' || !c || c.complete) continue;
    if (!visibleOnBoard(t, filters, reportedNsfw)) continue;
    const active =
      t.stats.txns.h6.buys + t.stats.txns.h6.sells > 0 || now - t.createdAt <= KING_WINDOW_MS;
    if (!active) continue;
    if (!best || c.progressBps > (best.stats.curve?.progressBps ?? 0)) best = t;
  }
  return best;
}

export function useKing(filters: BoardFilters, reportedNsfw: ReadonlySet<string>) {
  const h6 = useTrending('h6', 50);
  const stretch = usePulse('stretch');
  const king = useMemo(() => {
    const byTa = new Map<string | null, TokenWithStats>();
    for (const t of [...h6.tokens, ...stretch.tokens]) byTa.set(t.ta, t);
    return pickKing([...byTa.values()], Date.now(), filters, reportedNsfw);
  }, [h6.tokens, stretch.tokens, filters, reportedNsfw]);
  return { king, isLoading: h6.isLoading && stretch.isLoading };
}
