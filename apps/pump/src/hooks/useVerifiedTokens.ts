/**
 * Verified tokens (02 §11 curated list) for the lookalike warning: the top of `/tokens` by mcap
 * across all statuses, verified ones kept. The list is small (test tokens, bridged assets), so
 * one page of 200 covers it; a verified token outside that page is not compared (DECISIONS).
 */
import { useDegen } from '@degen/react';
import { useQuery } from '@tanstack/react-query';
import type { VerifiedRef } from '../lib/lookalike';

export function useVerifiedTokens() {
  const { api } = useDegen();
  const q = useQuery({
    queryKey: ['pump', 'verified-tokens'],
    queryFn: async ({ signal }): Promise<VerifiedRef[]> => {
      const page = await api.tokens({ sort: 'mcap', status: 'all', limit: 200 }, signal);
      return page.items
        .filter((t) => t.verified)
        .map((t) => ({ ta: t.ta, symbol: t.symbol, name: t.name }));
    },
    staleTime: 10 * 60_000,
  });
  return { ...q, verified: q.data ?? [] };
}
