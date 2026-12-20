/** Degen Terminal (P13): Pulse, one-click trades from trading wallets, live PnL, wallet tracking. */
import './app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { DegenProvider } from '@degen/react';
import { router } from './router';
import { TerminalProvider } from './terminal/context';
import { APP_ID, createTerminal } from './terminal/runtime';

const terminal = createTerminal();

const el = document.getElementById('root');
if (el) {
  createRoot(el).render(
    <StrictMode>
      <DegenProvider
        appId={APP_ID}
        network={terminal.network}
        api={terminal.api}
        ws={terminal.ws}
        client={terminal.client}
        router={terminal.router}
        queryClient={terminal.queryClient}
        autoConnect
      >
        <TerminalProvider value={terminal}>
          <RouterProvider router={router} />
        </TerminalProvider>
      </DegenProvider>
    </StrictMode>,
  );
}
