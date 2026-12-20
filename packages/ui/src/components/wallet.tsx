import { BRAND, DENOM } from '@degen/config';
import type { Address, Amount as AmountT } from '@degen/types';
import {
  ChevronDown,
  Copy,
  ExternalLink,
  LogOut,
  PieChart,
  Wallet as WalletIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Insignia } from '../insignia/Insignia';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { formatAmount, shortAddress } from '../lib/format';
import { links } from '../lib/links';
import { playSound } from '../lib/sound';
import { Button, Spinner } from './Button';
import { displayName } from './labels';
import { Modal, Popover } from './overlay';
import { toast } from './toast';

export type WalletId = 'degen' | 'keplr' | 'leap';

export interface WalletAvailability {
  degen: boolean;
  keplr: boolean;
  leap: boolean;
}

/** External install pages (UNVERIFIED: checked by hand, not by a test). */
export const WALLET_INSTALL_URLS: Record<Exclude<WalletId, 'degen'>, string> = {
  keplr: 'https://www.keplr.app/get',
  leap: 'https://www.leapwallet.io/download',
};

type WalletWindow = Window & { keplr?: unknown; leap?: unknown; degen?: { isDegen?: boolean } };

/**
 * Detects installed wallets: the network's own wallet via the `degen:announceProvider` handshake (02 §5),
 * Keplr and Leap via their injected globals. Re-checks when the tab regains focus.
 */
export function useWalletAvailability(): WalletAvailability {
  const [avail, setAvail] = useState<WalletAvailability>({
    degen: false,
    keplr: false,
    leap: false,
  });
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const w = window as WalletWindow;
    const check = () =>
      setAvail((a) => ({
        degen: a.degen || Boolean(w.degen?.isDegen),
        keplr: Boolean(w.keplr),
        leap: Boolean(w.leap),
      }));
    const onAnnounce = () => setAvail((a) => ({ ...a, degen: true }));
    window.addEventListener('degen:announceProvider', onAnnounce);
    window.dispatchEvent(new CustomEvent('degen:requestProvider'));
    check();
    window.addEventListener('focus', check);
    return () => {
      window.removeEventListener('degen:announceProvider', onAnnounce);
      window.removeEventListener('focus', check);
    };
  }, []);
  return avail;
}

const WALLETS: Array<{ id: WalletId; name: string; note: string }> = [
  { id: 'degen', name: `${BRAND.short} Wallet`, note: 'Extension or web wallet' },
  { id: 'keplr', name: 'Keplr', note: 'Browser extension' },
  { id: 'leap', name: 'Leap', note: 'Browser extension' },
];

export interface ConnectWalletModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (id: WalletId) => void;
  /** wallet currently connecting (shows a spinner, blocks other picks) */
  connecting?: WalletId | null;
  /** humanized connection error */
  error?: string | null;
  /** override detection (tests, stories) */
  availability?: WalletAvailability;
  /** where «Open web wallet» leads; default: the wallet app */
  webWalletHref?: string;
}

/** Wallet picker: the network wallet, Keplr, Leap; install / web-wallet links when missing. */
export function ConnectWalletModal({
  open,
  onClose,
  onSelect,
  connecting = null,
  error,
  availability,
  webWalletHref,
}: ConnectWalletModalProps) {
  const detected = useWalletAvailability();
  const avail = availability ?? detected;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Connect wallet"
      eyebrow="Testnet"
      size="sm"
      dismissible={!connecting}
      description="Keys stay in your wallet. Testnet only: tokens have no value."
    >
      <ul className="dg-wallets">
        {WALLETS.map((w) => {
          const installed = avail[w.id];
          const busy = connecting === w.id;
          return (
            <li key={w.id} className="dg-wallets__item">
              <span className="dg-wallets__icon" aria-hidden>
                {w.id === 'degen' ? (
                  <Insignia app="wallet" size={22} title={null} />
                ) : (
                  <WalletIcon size={20} strokeWidth={1.5} />
                )}
              </span>
              <span className="dg-wallets__text">
                <span className="dg-wallets__name">{w.name}</span>
                <span className="dg-wallets__note">{installed ? w.note : 'Not detected'}</span>
              </span>
              {installed ? (
                <Button
                  size="sm"
                  variant={w.id === 'degen' ? 'primary' : 'secondary'}
                  loading={busy}
                  disabled={Boolean(connecting) && !busy}
                  onClick={() => onSelect(w.id)}
                  aria-label={`Connect ${w.name}`}
                >
                  Connect
                </Button>
              ) : w.id === 'degen' ? (
                <a
                  className="dg-btn dg-btn--secondary dg-btn--sm"
                  href={webWalletHref ?? links().wallet.home()}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${w.name} web app`}
                >
                  <span className="dg-btn__content">
                    <span className="dg-btn__label">Open web wallet</span>
                  </span>
                </a>
              ) : (
                <a
                  className="dg-btn dg-btn--ghost dg-btn--sm"
                  href={WALLET_INSTALL_URLS[w.id]}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Install ${w.name}`}
                >
                  <span className="dg-btn__content">
                    <span className="dg-btn__label">Install</span>
                    <span className="dg-btn__icon">
                      <ExternalLink size={13} strokeWidth={1.5} />
                    </span>
                  </span>
                </a>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="dg-field__error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------

export interface WalletAccount {
  address: Address;
  name?: string | null;
}

export interface WalletButtonProps {
  account: WalletAccount | null;
  /** native balance in base units */
  balance?: AmountT | null;
  connecting?: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  /** default: Terminal portfolio */
  portfolioHref?: string;
  className?: string;
  /** extra menu items */
  menuExtra?: ReactNode;
}

/** `Connect` → name/address + DEGEN balance + menu: Copy, Scan, Portfolio, Disconnect (03 §8). */
export function WalletButton({
  account,
  balance,
  connecting,
  onConnect,
  onDisconnect,
  portfolioHref,
  className,
  menuExtra,
}: WalletButtonProps) {
  if (!account) {
    return (
      <Button
        variant="primary"
        size="sm"
        loading={connecting}
        onClick={onConnect}
        className={className}
      >
        Connect
      </Button>
    );
  }
  const who = account.name ? displayName(account.name) : shortAddress(account.address);
  const trigger = (
    <button type="button" className={cn('dg-walletbtn', className)} aria-label={`Wallet ${who}`}>
      {balance !== undefined && balance !== null && (
        <span className="dg-walletbtn__bal dg-mono">
          {formatAmount(balance, DENOM.exponent, { compact: true })}{' '}
          <span className="dg-unit">{DENOM.display}</span>
        </span>
      )}
      <span className={cn('dg-walletbtn__who', !account.name && 'dg-mono')}>{who}</span>
      <ChevronDown size={14} strokeWidth={1.5} aria-hidden />
    </button>
  );
  return (
    <Popover trigger={trigger} label="Wallet menu" role="menu" side="bottom-end">
      {(close) => (
        <div className="dg-menu">
          <div className="dg-menu__head">
            <span className="dg-mark">Connected</span>
            <span className="dg-mono dg-menu__addr">{shortAddress(account.address)}</span>
          </div>
          <button
            type="button"
            role="menuitem"
            className="dg-menu__item"
            onClick={async () => {
              if (await copyText(account.address)) {
                playSound('tick');
                toast.success('Copied', { duration: 1600 });
              }
              close();
            }}
          >
            <Copy size={15} strokeWidth={1.5} /> Copy address
          </button>
          <a
            role="menuitem"
            className="dg-menu__item"
            href={links().scan.address(account.address)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={close}
          >
            <ExternalLink size={15} strokeWidth={1.5} /> View in Scan
          </a>
          <a
            role="menuitem"
            className="dg-menu__item"
            href={portfolioHref ?? links().trade.portfolio()}
            onClick={close}
          >
            <PieChart size={15} strokeWidth={1.5} /> Portfolio
          </a>
          {menuExtra}
          <button
            type="button"
            role="menuitem"
            className="dg-menu__item dg-menu__item--danger"
            onClick={() => {
              close();
              onDisconnect();
            }}
          >
            <LogOut size={15} strokeWidth={1.5} /> Disconnect
          </button>
        </div>
      )}
    </Popover>
  );
}

/** Inline «connecting…» placeholder for headers while the provider restores a session. */
export function WalletRestoring() {
  return (
    <span className="dg-walletbtn dg-walletbtn--ghost" aria-live="polite">
      <Spinner label="Restoring wallet" />
    </span>
  );
}
