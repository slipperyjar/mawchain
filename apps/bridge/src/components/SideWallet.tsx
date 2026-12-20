/** The wallet chip next to a side of the form: Degen wallet, or the external EVM / Solana wallet. */
import { Unplug } from 'lucide-react';
import type { BridgeChain } from '@degen/config';
import { useWallet } from '@degen/react';
import { shortHash } from '@degen/sdk/core';
import { AddressLabel, Button, IconButton } from '@degen/ui';
import { disconnectEvm, disconnectSolana, useExternal } from '../hooks/external.ts';
import { openConnect } from '../shell/connect.ts';

export interface SideWalletProps {
  /** null: the Degen side */
  chain: BridgeChain | null;
  onConnectExternal: (kind: BridgeChain['kind']) => void;
}

export function SideWallet({ chain, onConnectExternal }: SideWalletProps) {
  const degen = useWallet();
  const ext = useExternal();
  if (!chain) {
    if (degen.account)
      return <AddressLabel address={degen.account.address} name={degen.name} copy />;
    return (
      <Button
        size="sm"
        variant="secondary"
        onClick={openConnect}
        loading={degen.status === 'connecting'}
      >
        Connect
      </Button>
    );
  }
  const addr = chain.kind === 'evm' ? (ext.evm?.address ?? null) : (ext.solana?.address ?? null);
  const name = chain.kind === 'evm' ? ext.evm?.wallet.name : ext.solana?.wallet.name;
  if (!addr)
    return (
      <Button
        size="sm"
        variant="secondary"
        loading={ext.connecting === chain.kind}
        onClick={() => onConnectExternal(chain.kind)}
      >
        Connect
      </Button>
    );
  return (
    <span className="inline-flex items-center gap-1">
      <span className="bridge-mono" title={`${addr} · ${name ?? ''}`}>
        {shortHash(addr, 6, 4)}
      </span>
      <IconButton
        size="sm"
        variant="ghost"
        label="Disconnect"
        onClick={() => (chain.kind === 'evm' ? disconnectEvm() : void disconnectSolana())}
      >
        <Unplug size={14} strokeWidth={1.5} />
      </IconButton>
    </span>
  );
}
