/** `/watchlist` — starred tokens (local; synced to the account after sign-in, P12 §1). */
import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { BRAND } from '@degen/config';
import { degenKeys, useDegen, useSession } from '@degen/react';
import type { TokenWithStats } from '@degen/types';
import { EmptyState } from '@degen/ui';
import { TokenListView } from '../components/TokenListView';
import { useWatchlist } from '../lib/watchlist';
import { usePageTitle } from '../lib/title';

export default function Watchlist() {
  usePageTitle('Watchlist');
  const { api } = useDegen();
  const { isSignedIn, matchesWallet } = useSession();
  const tas = useWatchlist((s) => s.tas);
  const results = useQueries({
    queries: tas.map((ta) => ({
      queryKey: degenKeys.token(ta),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.token(ta, signal),
      staleTime: 15_000,
      refetchInterval: 30_000,
    })),
  });
  const rows = useMemo(
    () => results.flatMap((r) => (r.data ? [r.data as TokenWithStats] : [])),
    [results],
  );
  const loading = tas.length > 0 && results.some((r) => r.isLoading) && rows.length === 0;
  const failed = results.find((r) => r.error)?.error ?? null;
  return (
    <div className="page grid gap-gap">
      <header className="flex flex-col gap-1">
        <h1 className="text-22 font-semibold text-bone">Watchlist</h1>
        <p className="text-13 text-bone-dim">
          {isSignedIn && matchesWallet
            ? `Synced to your wallet session across ${BRAND.short} apps.`
            : 'Saved in this browser. Connect a wallet and sign in to sync it.'}
        </p>
      </header>
      {tas.length === 0 ? (
        <EmptyState
          phrase="Your watchlist is empty."
          hint="Star a token in any table to watch it here."
          action={
            <Link to="/" className="text-chem underline-offset-4 hover:underline">
              Open trending
            </Link>
          }
        />
      ) : (
        <TokenListView
          label="Watchlist"
          rows={rows}
          loading={loading}
          error={rows.length === 0 ? failed : null}
          ranked={false}
          defaultWindow="h1"
          windowTitle="Stats"
        />
      )}
    </div>
  );
}
