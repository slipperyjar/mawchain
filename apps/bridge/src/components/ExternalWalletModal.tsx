/**
 * Picker for an external wallet: EVM wallets found over EIP-6963, Solana wallets over the Wallet
 * Standard. Rows show the name each wallet announces (cleaned); no logos and no hardcoded brands.
 */
import { useState } from 'react';
import type { BridgeChainKind } from '@degen/config';
import { Button, EmptyState, Modal } from '@degen/ui';
import {
  connectEvm,
  connectSolana,
  useEvmWallets,
  useExternal,
  useSolanaWallets,
} from '../hooks/external.ts';
import { humanizeError } from '../lib/errors.ts';

export interface ExternalWalletModalProps {
  kind: BridgeChainKind | null;
  onClose: () => void;
}

const TITLE: Record<BridgeChainKind, string> = {
  evm: 'Connect an EVM wallet',
  solana: 'Connect a Solana wallet',
};

export function ExternalWalletModal({ kind, onClose }: ExternalWalletModalProps) {
  const evm = useEvmWallets();
  const solana = useSolanaWallets();
  const connecting = useExternal((s) => s.connecting);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const list = kind === 'evm' ? evm : kind === 'solana' ? solana : [];

  const pick = async (id: string) => {
    setError(null);
    setPicked(id);
    try {
      if (kind === 'evm') {
        const w = evm.find((x) => x.id === id);
        if (w) await connectEvm(w);
      } else {
        const w = solana.find((x) => x.id === id);
        if (w) await connectSolana(w);
      }
      onClose();
    } catch (e) {
      setError(humanizeError(e).title);
    } finally {
      setPicked(null);
    }
  };

  return (
    <Modal
      open={kind !== null}
      onClose={onClose}
      title={kind ? TITLE[kind] : ''}
      eyebrow="[ EXTERNAL ]"
      description="Keys stay in your wallet. The bridge only asks it to sign."
      size="sm"
    >
      {list.length === 0 ? (
        <EmptyState
          compact
          phrase="No wallet on this frequency."
          hint={
            kind === 'evm'
              ? 'Install an EVM wallet extension, or open this page in a wallet app browser.'
              : 'Install a Solana wallet extension, or open this page in a wallet app browser.'
          }
        />
      ) : (
        <ul className="grid gap-2" aria-label="Wallets">
          {list.map((w) => (
            <li key={w.id}>
              <Button
                block
                variant="secondary"
                loading={connecting !== null && picked === w.id}
                disabled={connecting !== null && picked !== w.id}
                onClick={() => void pick(w.id)}
              >
                {w.name}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="bridge-warn bridge-warn--down mt-3">
          {error}
        </p>
      )}
    </Modal>
  );
}
