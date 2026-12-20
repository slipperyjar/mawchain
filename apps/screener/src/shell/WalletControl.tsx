/**
 * Wallet button + connect modal + ADR-036 session (02 §6). Browsing needs none of it: the wallet
 * is only for the watchlist sync, token profile edits and boosts.
 */
import { useState } from 'react';
import { LogIn, LogOut } from 'lucide-react';
import { useSession, useWallet } from '@degen/react';
import { ConnectWalletModal, WalletButton, toast, type WalletId } from '@degen/ui';
import { errorText } from '../lib/errors';
import { useConnectModal } from './connect';

export function WalletControl() {
  const w = useWallet();
  const s = useSession();
  const open = useConnectModal((m) => m.open);
  const show = useConnectModal((m) => m.show);
  const hide = useConnectModal((m) => m.hide);
  const [connecting, setConnecting] = useState<WalletId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const connect = async (id: WalletId) => {
    setConnecting(id);
    setError(null);
    try {
      await w.connect(id);
      hide();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setConnecting(null);
    }
  };

  const signedIn = s.isSignedIn && s.matchesWallet;
  return (
    <>
      <WalletButton
        account={w.account ? { address: w.account.address, name: w.name } : null}
        balance={w.balance}
        connecting={w.status === 'connecting'}
        onConnect={show}
        onDisconnect={() => {
          void w.disconnect();
          if (s.isSignedIn) void s.signOut().catch(() => undefined);
        }}
        menuExtra={
          signedIn ? (
            <button
              type="button"
              role="menuitem"
              className="dg-menu__item"
              onClick={() => void s.signOut().catch((e: unknown) => toast.error(errorText(e)))}
            >
              <LogOut size={15} strokeWidth={1.5} /> Sign out
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="dg-menu__item"
              disabled={s.isSigningIn}
              onClick={() =>
                void s
                  .signIn()
                  .then(() => toast.success('Signed in. Watchlist syncs now.'))
                  .catch((e: unknown) => toast.error(errorText(e)))
              }
            >
              <LogIn size={15} strokeWidth={1.5} /> Sign in to sync watchlist
            </button>
          )
        }
      />
      <ConnectWalletModal
        open={open}
        onClose={hide}
        onSelect={(id) => void connect(id)}
        connecting={connecting}
        error={error}
      />
    </>
  );
}
