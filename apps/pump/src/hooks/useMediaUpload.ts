/**
 * Uploads to `POST /v1/media` (02 §7) with the ADR-036 session: when the session is missing or
 * belongs to another address, the wallet signs the sign-in message first (no gas), right where
 * the user is (deploy form, thread, profile).
 */
import { useDegen, useSession, useWallet } from '@degen/react';
import { WalletError, type MediaUpload } from '@degen/sdk';
import { useMutation } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useUi } from '../state/ui';

export function useEnsureSession() {
  const wallet = useWallet();
  const session = useSession();
  const openConnect = useUi((s) => s.openConnect);
  const ensure = useCallback(async () => {
    if (!wallet.address) {
      openConnect();
      throw new WalletError('NOT_CONNECTED', 'Connect a wallet first');
    }
    if (!session.matchesWallet) await session.signIn();
  }, [wallet.address, session, openConnect]);
  return { ensure, session, ready: !!wallet.address && session.matchesWallet };
}

export function useMediaUpload() {
  const { api } = useDegen();
  const { ensure, session, ready } = useEnsureSession();
  const upload = useMutation({
    mutationFn: async (p: { blob: Blob; filename: string }): Promise<MediaUpload> => {
      await ensure();
      return api.uploadMedia(p.blob, p.filename);
    },
  });
  return { upload, session, ready };
}
