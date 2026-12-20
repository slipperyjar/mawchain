/**
 * The main browser wallet (Degen Wallet, Keplr, Leap): deposits into the trading wallets, takes the
 * withdrawals, and signs the ADR-036 session that syncs settings, tracked wallets and the watchlist
 * (02 §6). It never trades: one-click trades sign with the trading wallets.
 */
import { LogIn, LogOut } from 'lucide-react';
import { useSession, useWallet } from '@degen/react';
import { links } from '@degen/sdk/links';
import { ConnectWalletModal, WalletButton, toast } from '@degen/ui';
import { errorLine } from '../lib/errors';
import { useUi } from '../state/ui';
import { useConnectFlow } from './connect';

export function WalletControl() {
  const w = useWallet();
  const s = useSession();
  const set = useUi((u) => u.set);
  const signedIn = s.isSignedIn && s.matchesWallet;
  return (
    <WalletButton
      account={w.account ? { address: w.account.address, name: w.name } : null}
      balance={w.balance}
      connecting={w.status === 'connecting'}
      onConnect={() => set({ connect: true })}
      onDisconnect={() => {
        void w.disconnect();
        if (s.isSignedIn) void s.signOut().catch(() => undefined);
      }}
      portfolioHref={links().trade.portfolio()}
      menuExtra={
        signedIn ? (
          <button
            type="button"
            role="menuitem"
            className="dg-menu__item"
            onClick={() => void s.signOut().catch((e: unknown) => toast.error(errorLine(e)))}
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
                .then(() => toast.success('Signed in. Settings and tracked wallets sync now.'))
                .catch((e: unknown) => toast.error(errorLine(e)))
            }
          >
            <LogIn size={15} strokeWidth={1.5} /> Sign in to sync settings
          </button>
        )
      }
    />
  );
}

/**
 * The connect dialog. A deposit or a withdrawal opens it in place of its own dialog
 * (`connectFrom`) and gets its dialog back once the wallet is connected or the dialog is closed.
 */
export function ConnectDialog() {
  const open = useUi((u) => u.connect);
  const finish = useUi((u) => u.finishConnect);
  const { connecting, error, connect } = useConnectFlow();
  return (
    <ConnectWalletModal
      open={open}
      onClose={finish}
      onSelect={(id) => void connect(id)}
      connecting={connecting}
      error={error}
    />
  );
}
