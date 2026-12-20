/** Entry: styles, the Degen provider (memo `degen:app=swap;v=1`, wallet auto-reconnect), routes. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { getEnv } from '@degen/config';
import { DegenProvider } from '@degen/react';
import { DegenSocket } from '@degen/sdk';
import { router } from './router.tsx';
import './app.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from index.html');

// The page owns the socket for its whole life. A provider-owned socket is closed for good by the
// provider's effect cleanup, which StrictMode runs once on mount in development (DECISIONS P10).
const ws = new DegenSocket({ network: getEnv(), batchMs: 50 });

createRoot(root).render(
  <StrictMode>
    <DegenProvider appId="swap" autoConnect ws={ws}>
      <RouterProvider router={router} />
    </DegenProvider>
  </StrictMode>,
);
