/** `/`: the bridge form, pause banner, faucets and the latest transfers of this browser. */
import { useEffect } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { EmptyState, NotchedCard } from '@degen/ui';
import { BridgeCard } from '../components/BridgeCard.tsx';
import { History } from '../components/History.tsx';
import { FaucetLinks, PauseBanner } from '../components/Notices.tsx';
import { useBridgeForm } from '../hooks/useBridgeForm.ts';
import { intentFromSearch, searchFromIntent, type BridgeIntent } from '../lib/deeplink.ts';
import { DEGEN_NAME } from '../lib/networks.ts';

export function BridgePage() {
  const search = useSearch({ from: '/' });
  const intent = intentFromSearch(search);
  if (!intent)
    return (
      <div className="bridge-page">
        <NotchedCard title="Bridge">
          <EmptyState
            phrase="No crossings on this network."
            hint="This environment has no bridge networks configured."
          />
        </NotchedCard>
      </div>
    );
  return <BridgeForm intent={intent} />;
}

function BridgeForm({ intent }: { intent: BridgeIntent }) {
  const f = useBridgeForm(intent);
  const navigate = useNavigate();
  const symbol = f.asset?.symbol ?? null;
  const chainId = f.chain?.id ?? intent.chain;
  // Keep the URL a shareable deep link of the current form (02 §8).
  useEffect(() => {
    void navigate({
      to: '/',
      search: searchFromIntent({ dir: f.dir, chain: chainId, asset: null, amount: '' }, symbol),
      replace: true,
    });
  }, [f.dir, chainId, symbol, navigate]);
  const where = f.degenPaused ? DEGEN_NAME : f.paused ? (f.chain?.name ?? null) : null;
  return (
    <div className="bridge-page">
      <PauseBanner paused={f.paused} where={where} />
      <div className="bridge-grid">
        <BridgeCard f={f} />
        <aside className="grid content-start gap-4">
          <FaucetLinks />
          <History limit={5} />
        </aside>
      </div>
    </div>
  );
}
