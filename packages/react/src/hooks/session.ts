import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { signIn, WalletError } from '@degen/sdk';
import type { Session } from '@degen/types';
import { useDegen, useWalletState } from '../context.tsx';
import { degenKeys } from '../keys.ts';

/**
 * ADR-036 session (02 §6): the API cookie `degen_session` covers every subdomain. `signIn` asks the
 * connected wallet to sign the server's message (checked for brand, host, address and freshness
 * first); `signOut` clears the cookie. `matchesWallet` is false when the session belongs to another
 * address than the connected wallet.
 */
export function useSession(opts: { host?: string } = {}) {
  const { api } = useDegen();
  const wallet = useWalletState();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: degenKeys.session(),
    queryFn: ({ signal }) => api.authMe(signal),
    staleTime: 60_000,
  });

  const signInMutation = useMutation({
    mutationFn: async (): Promise<Session> => {
      const signer = wallet.signer;
      const account = wallet.account;
      if (!signer || !account) throw new WalletError('NOT_CONNECTED', 'Connect a wallet first');
      return signIn(
        { getAccount: async () => account, signArbitrary: (d) => signer.signArbitrary(d) },
        api,
        { host: opts.host },
      );
    },
    onSuccess: (s) => qc.setQueryData(degenKeys.session(), s),
  });
  const signOutMutation = useMutation({
    mutationFn: () => api.authLogout(),
    onSuccess: () => qc.setQueryData(degenKeys.session(), null),
  });

  const session = query.data ?? null;
  return {
    session,
    isLoading: query.isLoading,
    isSignedIn: !!session,
    canSignIn: wallet.status === 'connected',
    matchesWallet: !!session && session.address === wallet.account?.address,
    signIn: useCallback(() => signInMutation.mutateAsync(), [signInMutation]),
    signOut: useCallback(() => signOutMutation.mutateAsync(), [signOutMutation]),
    isSigningIn: signInMutation.isPending,
    error: (signInMutation.error ?? signOutMutation.error ?? query.error ?? null) as Error | null,
  };
}
