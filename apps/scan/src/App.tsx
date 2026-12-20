/** Providers of Scan: the SDK stack (`DegenProvider`; Scan is read-only and sends no txs) and the router. */
import { RouterProvider, type RouterHistory } from '@tanstack/react-router';
import { useState } from 'react';
import { DegenProvider, type DegenProviderProps } from '@degen/react';
import { createScanRouter } from './router';

export interface ScanAppProps {
  history?: RouterHistory;
  /** Pre-built SDK clients (tests). */
  clients?: Pick<DegenProviderProps, 'api' | 'client' | 'ws' | 'queryClient'>;
}

export function ScanApp({ history, clients }: ScanAppProps) {
  const [router] = useState(() => createScanRouter(history));
  return (
    <DegenProvider {...clients}>
      <RouterProvider router={router} />
    </DegenProvider>
  );
}
