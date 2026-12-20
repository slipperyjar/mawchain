/** Entry: styles, the Degen provider (memo `degen:app=bridge;v=1`, wallet auto-reconnect), routes. */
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

// The page owns the socket for its whole life (StrictMode would close a provider-owned one,
// DECISIONS P10).
const ws = new DegenSocket({ network: getEnv(), batchMs: 50 });

createRoot(root).render(
  <StrictMode>
    <DegenProvider appId="bridge" autoConnect ws={ws}>
      <RouterProvider router={router} />
    </DegenProvider>
  </StrictMode>,
);
