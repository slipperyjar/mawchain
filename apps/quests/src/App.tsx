/**
 * Providers of the quests app: the SDK stack (`DegenProvider`; the app sends no transactions, it
 * only signs the ADR-036 sign-in), the quests client and the router.
 */
import { DegenProvider, type DegenProviderProps } from '@degen/react';
import type { DegenQuests } from '@degen/sdk';
import { RouterProvider, type RouterHistory } from '@tanstack/react-router';
import { useMemo } from 'react';
import { appNetwork, appQuests } from './lib/clients.ts';
import { QuestsContext } from './lib/context.ts';
import { makeRouter } from './router.tsx';

export interface QuestsAppProps {
  /** Pre-built SDK clients and quests client (tests). */
  clients?: Pick<DegenProviderProps, 'api' | 'client' | 'ws' | 'queryClient' | 'signer'> & {
    quests: DegenQuests;
  };
  /** Memory history (tests). */
  history?: RouterHistory;
  /** e2e only: the TEST ONLY in-memory signer, see e2e-signer.ts */
  signer?: DegenProviderProps['signer'];
}

export function QuestsApp({ clients, history, signer }: QuestsAppProps) {
  const network = useMemo(() => (clients ? undefined : appNetwork()), [clients]);
  const quests = useMemo(() => clients?.quests ?? appQuests(), [clients]);
  const router = useMemo(() => makeRouter(history), [history]);
  return (
    <DegenProvider network={network} signer={signer} {...clients} appId="quests" autoConnect>
      <QuestsContext.Provider value={quests}>
        <RouterProvider router={router} />
      </QuestsContext.Provider>
    </DegenProvider>
  );
}
