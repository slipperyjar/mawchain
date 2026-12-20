/**
 * Uploads and creator settings need the ADR-036 session (02 §6): when it is missing or belongs to
 * another address, the wallet signs the sign-in message first (no gas), right where the user is.
 */
import { useDegen, useSession, useWallet } from '@degen/react';
import { WalletError, type MediaKind, type MediaUpload } from '@degen/sdk';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useUi } from '../state/ui';

export function useEnsureSession() {
  const wallet = useWallet();
  const session = useSession();
  const openConnect = useUi((s) => s.openConnect);
  // One deploy runs dozens of uploads from the `ensure` of the click's render: it reads the live
  // wallet and session, signs in once for all of them (concurrent calls share the request) and
  // remembers the sign-in until the session query shows it.
  const live = useRef({ address: wallet.address, session });
  const signedFor = useRef<string | null>(null);
  const pending = useRef<Promise<void> | null>(null);
  useLayoutEffect(() => {
    live.current = { address: wallet.address, session };
  });
  useEffect(() => {
    if (session.matchesWallet) signedFor.current = null;
  }, [session.matchesWallet]);
  const ensure = useCallback(async () => {
    const { address, session: s } = live.current;
    if (!address) {
      openConnect();
      throw new WalletError('NOT_CONNECTED', 'Connect a wallet first');
    }
    if (s.matchesWallet || signedFor.current === address) return;
    pending.current ??= s
      .signIn()
      .then(() => {
        signedFor.current = address;
      })
      .finally(() => {
        pending.current = null;
      });
    await pending.current;
  }, [openConnect]);
  return { ensure, session, ready: !!wallet.address && session.matchesWallet };
}

/** `POST /media` with the session ensured first. */
export function useUploader() {
  const { api } = useDegen();
  const { ensure, ready } = useEnsureSession();
  const upload = useCallback(
    async (blob: Blob, filename: string, kind: MediaKind = 'image'): Promise<MediaUpload> => {
      await ensure();
      return api.uploadMedia(blob, filename, kind);
    },
    [api, ensure],
  );
  return { upload, ensure, ready };
}
