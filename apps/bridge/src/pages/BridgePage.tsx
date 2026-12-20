/** `/`: the bridge form, pause banner, faucets and the latest transfers of this browser. */
import { useEffect } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { EmptyState, NotchedCard } from '@degen/ui';
import { BridgeCard } from '../components/BridgeCard.tsx';
import { History } from '../components/History.tsx';
import { FaucetLinks, PauseBanner } from '../components/Notices.tsx';
import { PageHead } from '../components/PageHead.tsx';
import { useBridgeForm } from '../hooks/useBridgeForm.ts';
import { intentFromSearch, searchFromIntent, type BridgeIntent } from '../lib/deeplink.ts';
import { DEGEN_NAME, externalChains } from '../lib/networks.ts';

/** "Local EVM and Local Solana" from the configured networks, never a hardcoded list. */
function networkList(): string {
  const names = externalChains().map((c) => c.name);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function Head() {
  return (
    <PageHead
      eyebrow={`${DEGEN_NAME} Bridge · testnet`}
      title="Bridge test coins"
      lead={`Move test coins between ${networkList() || 'other test networks'} and ${DEGEN_NAME}.`}
    />
  );
}

export function BridgePage() {
  const search = useSearch({ from: '/' });
  const intent = intentFromSearch(search);
  if (!intent)
    return (
      <div className="bridge-page bridge-page--narrow">
        <Head />
        <NotchedCard>
          <EmptyState
            phrase="No bridge on this network."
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
      <Head />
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
