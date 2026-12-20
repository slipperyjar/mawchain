/**
 * Providers: DegenProvider (`appId="nft"` tags every tx memo `degen:app=nft;v=1`, 02 §1.6; the
 * last browser wallet reconnects) and the router.
 */
import { DegenProvider } from '@degen/react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';

export function App() {
  return (
    <DegenProvider appId="nft" autoConnect>
      <RouterProvider router={router} />
    </DegenProvider>
  );
}
