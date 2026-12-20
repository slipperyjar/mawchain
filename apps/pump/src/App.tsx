/**
 * Providers: DegenProvider (`appId="pump"` tags every tx memo `degen:app=pump;v=1`, 02 §1.6;
 * the last browser wallet reconnects), the shared live-stats store of the board, the router.
 */
import { DegenProvider } from '@degen/react';
import { RouterProvider } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { LiveStatsContext } from './hooks/useLiveStats';
import { LiveStatsStore } from './lib/live';
import { router } from './router';

export function App() {
  const [store] = useState(() => new LiveStatsStore());
  useEffect(() => () => store.dispose(), [store]);
  return (
    <DegenProvider appId="pump" autoConnect>
      <LiveStatsContext.Provider value={store}>
        <RouterProvider router={router} />
      </LiveStatsContext.Provider>
    </DegenProvider>
  );
}
