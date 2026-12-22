/**
 * "Add network" (P16 §1.2): Keplr / Leap get `experimentalSuggestChain` with the chain info of
 * 01 §16; the network's own wallet has it built in, so it gets a link to the wallet instead.
 */
import { suggestChain, type SuggestableWallet } from '@degen/sdk/suggest';
import { WalletError } from '@degen/sdk/core';
import {
  Button,
  Insignia,
  Popover,
  WALLET_INSTALL_URLS,
  links,
  toast,
  useWalletAvailability,
} from '@degen/ui';
import { Check, ExternalLink, Plus, Wallet } from 'lucide-react';
import { useState } from 'react';
import { BRAND } from '@degen/config';

const NAMES: Record<SuggestableWallet, string> = { keplr: 'Keplr', leap: 'Leap' };

export interface AddNetworkProps {
  /** injected in tests */
  suggest?: typeof suggestChain;
}

export function AddNetwork({ suggest = suggestChain }: AddNetworkProps) {
  const avail = useWalletAvailability();
  const [busy, setBusy] = useState<SuggestableWallet | null>(null);
  const [added, setAdded] = useState<Partial<Record<SuggestableWallet, boolean>>>({});

  const add = async (kind: SuggestableWallet) => {
    setBusy(kind);
    try {
      const { chainId } = await suggest(kind);
      setAdded((a) => ({ ...a, [kind]: true }));
      toast.success(`${BRAND.name} added to ${NAMES[kind]}`, { description: chainId });
    } catch (e) {
      const msg =
        e instanceof WalletError && e.code === 'NOT_INSTALLED'
          ? `${NAMES[kind]} is not installed`
          : `${NAMES[kind]} did not add the network`;
      toast.error(msg, { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Popover
      label="Add network"
      side="bottom-start"
      trigger={
        <button type="button" className="dg-btn dg-btn--secondary dg-btn--lg">
          <span className="dg-btn__content">
            <span className="dg-btn__icon">
              <Plus size={16} strokeWidth={1.5} aria-hidden />
            </span>
            <span className="dg-btn__label">Add network</span>
          </span>
        </button>
      }
    >
      {() => (
        <div className="hub-addnet" role="group" aria-label="Add the network to a wallet">
          <p className="hub-addnet__title">Add {BRAND.name} to a wallet</p>
          <ul className="hub-addnet__list">
            <li className="hub-addnet__row">
              <span className="hub-addnet__icon" aria-hidden>
                <Insignia app="wallet" size={20} title={null} />
              </span>
              <span className="hub-addnet__text">
                <span className="hub-addnet__name">{BRAND.short} Wallet</span>
                <span className="hub-addnet__note">
                  {avail.degen ? 'Detected: the network is built in' : 'Network built in'}
                </span>
              </span>
              <a
                className="dg-btn dg-btn--ghost dg-btn--sm"
                href={links().wallet.home()}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span className="dg-btn__content">
                  <span className="dg-btn__label">{avail.degen ? 'Open' : 'Get wallet'}</span>
                </span>
              </a>
            </li>
            {(['keplr', 'leap'] as const).map((kind) => (
              <li key={kind} className="hub-addnet__row">
                <span className="hub-addnet__icon" aria-hidden>
                  <Wallet size={18} strokeWidth={1.5} />
                </span>
                <span className="hub-addnet__text">
                  <span className="hub-addnet__name">{NAMES[kind]}</span>
                  <span className="hub-addnet__note">
                    {added[kind] ? 'Network added' : avail[kind] ? 'Detected' : 'Not detected'}
                  </span>
                </span>
                {avail[kind] ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busy === kind}
                    disabled={busy !== null && busy !== kind}
                    onClick={() => void add(kind)}
                    icon={added[kind] ? <Check size={14} strokeWidth={2} /> : undefined}
                    aria-label={`Add ${BRAND.name} to ${NAMES[kind]}`}
                  >
                    {added[kind] ? 'Added' : 'Add'}
                  </Button>
                ) : (
                  <a
                    className="dg-btn dg-btn--ghost dg-btn--sm"
                    href={WALLET_INSTALL_URLS[kind]}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Install ${NAMES[kind]}`}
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
            ))}
          </ul>
          <p className="hub-addnet__foot">
            Other wallets: <a href="/chain-info.json">chain-info.json</a>
          </p>
        </div>
      )}
    </Popover>
  );
}
