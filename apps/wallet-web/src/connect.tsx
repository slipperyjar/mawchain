/**
 * Screens of the popup provider window (`/connect?origin=…`) around the request queue.
 */
import { endpoints } from '@degen/config';
import { Button, ErrorState, NotchedCard, StencilLabel, TestnetBar, cleanText } from '@degen/ui';
import { useBackend, useView } from '@degen/wallet-core/ui';

/** Shown while no request is pending: the connection state of the opener site. */
export function ConnectIdle({ origin }: { origin: string }) {
  const view = useView();
  const backend = useBackend();
  const connected = view.sites.some((s) => s.origin === origin);
  return (
    <NotchedCard strong data-testid="connect-idle">
      <div className="wl-stack">
        <StencilLabel>{connected ? 'LINK ACTIVE' : 'STANDING BY'}</StencilLabel>
        <p className="wl-origin__host">{cleanText(new URL(origin).host)}</p>
        <p className="wl-muted">
          {connected
            ? 'Keep this window open while you use the site. Requests from it show up here.'
            : 'Waiting for the site to send a request.'}
        </p>
        <div className="wl-actions">
          {connected && (
            <Button variant="ghost" onClick={() => void backend.revokeSite(origin)}>
              Disconnect site
            </Button>
          )}
          <Button variant="secondary" onClick={() => window.close()}>
            Close window
          </Button>
        </div>
      </div>
    </NotchedCard>
  );
}

const REASONS = {
  'bad-origin':
    'This link does not name a valid site. Open the wallet from the site you want to connect.',
  'no-opener': 'This window was not opened by a site. Open it from the site you want to connect.',
} as const;

export function ConnectError({ reason }: { reason: keyof typeof REASONS }) {
  return (
    <div className="wl-frame wl-frame--compact" data-app="wallet">
      <TestnetBar chainId={endpoints().chainId} height={null} />
      <main className="wl-frame__main" id="main">
        <ErrorState title="Cannot connect" message={REASONS[reason]} />
      </main>
      <p className="wl-foot">Testnet. Not financial advice.</p>
    </div>
  );
}
