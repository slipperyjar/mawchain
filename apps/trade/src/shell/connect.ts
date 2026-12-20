/** Main wallet connect flow, shared by the top bar and the deposit/withdraw dialogs. */
import { useState } from 'react';
import { useWallet } from '@degen/react';
import type { WalletId } from '@degen/ui';
import { errorLine } from '../lib/errors';
import { useUi } from '../state/ui';

export function useConnectFlow() {
  const w = useWallet();
  const finish = useUi((s) => s.finishConnect);
  const [connecting, setConnecting] = useState<WalletId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connect = async (id: WalletId) => {
    setConnecting(id);
    setError(null);
    try {
      await w.connect(id);
      finish();
    } catch (e) {
      setError(errorLine(e));
    } finally {
      setConnecting(null);
    }
  };
  return { connecting, error, connect };
}
