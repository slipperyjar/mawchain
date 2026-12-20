/** Degen Screener (P12): public token tables, token pages and the public API page. */
import './app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { DegenProvider } from '@degen/react';
import { Button, EmptyState } from '@degen/ui';
import { isFramed } from './lib/frame';
import { router } from './router';

/** Shown instead of the app inside a frame: only `/embed/*` may be framed (P19 finding 001). */
function FramedNotice() {
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <EmptyState
        phrase="Open the screener in its own tab."
        hint="The app does not run inside a frame. Sites embed charts through the Embed button."
        action={
          <Button
            onClick={() => window.open(window.location.href, '_blank', 'noopener,noreferrer')}
          >
            Open screener
          </Button>
        }
      />
    </div>
  );
}

const el = document.getElementById('root');
if (el) {
  createRoot(el).render(
    <StrictMode>
      {isFramed(window) ? (
        <FramedNotice />
      ) : (
        <DegenProvider appId="screener" autoConnect>
          <RouterProvider router={router} />
        </DegenProvider>
      )}
    </StrictMode>,
  );
}
