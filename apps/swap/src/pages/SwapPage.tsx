/**
 * `/` — the swap screen (P10 §1). Desktop: the card on the left, the pair chart and trades on the
 * right. Mobile: the card full screen, the chart in a separate tab. Tokens live in the URL
 * (`/?in=&out=&amount=`, 02 §8), so every state of the form is a shareable deep link.
 */
import { Suspense, lazy, useEffect, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useDebounced } from '@degen/react';
import { Skeleton, Tabs, useIsMobile } from '@degen/ui';
import { chartDenom } from '../lib/chart.ts';
import { SwapCard } from '../components/SwapCard.tsx';
import { intentFromSearch, searchFromIntent } from '../lib/deeplink.ts';

const AMOUNT_SYNC_MS = 400;

// The chart (lightweight-charts) and trade feed load after the swap card: the card is what a
// visitor from a link needs first, and on mobile the chart sits behind a tab.
const PairPanel = lazy(() =>
  import('../components/PairPanel.tsx').then((m) => ({ default: m.PairPanel })),
);

type MobileTab = 'swap' | 'chart';

export function SwapPage() {
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });
  const isMobile = useIsMobile();
  const intent = intentFromSearch(search);
  const [typed, setTyped] = useState(intent.amount);
  const [tab, setTab] = useState<MobileTab>('swap');
  const { denomIn, denomOut } = intent;

  // Keep the amount in the URL (debounced) so the link always reproduces the form.
  const [syncedAmount] = useDebounced(typed, AMOUNT_SYNC_MS);
  useEffect(() => {
    if ((search.amount ?? '') === syncedAmount) return;
    void navigate({
      search: searchFromIntent({ denomIn, denomOut, amount: syncedAmount }),
      replace: true,
    });
    // only the debounced amount drives this sync
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncedAmount]);

  const setPair = (next: { denomIn: string | null; denomOut: string | null }) =>
    void navigate({
      search: searchFromIntent({ ...next, amount: typed }),
      replace: true,
    });

  const onSelect = (side: 'in' | 'out', denom: string) => {
    if (side === 'in') {
      setPair(
        denom === denomOut ? { denomIn: denom, denomOut: denomIn } : { denomIn: denom, denomOut },
      );
    } else {
      setPair(
        denom === denomIn ? { denomIn: denomOut, denomOut: denom } : { denomIn, denomOut: denom },
      );
    }
  };
  const onFlip = () => setPair({ denomIn: denomOut, denomOut: denomIn });

  const card = (
    <SwapCard
      denomIn={denomIn}
      denomOut={denomOut}
      typed={typed}
      setTyped={setTyped}
      onSelect={onSelect}
      onFlip={onFlip}
    />
  );
  const panel = (
    <Suspense fallback={<Skeleton height={420} />}>
      <PairPanel denomIn={denomIn} denomOut={denomOut} />
    </Suspense>
  );

  if (isMobile) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 px-3 py-3">
        <Tabs<MobileTab>
          label="Swap view"
          fill
          variant="boxed"
          value={tab}
          onChange={setTab}
          items={[
            { id: 'swap', label: 'Swap' },
            { id: 'chart', label: 'Chart' },
          ]}
        />
        {tab === 'swap' ? card : panel}
      </div>
    );
  }
  if (!chartDenom(denomIn, denomOut)) {
    return (
      <div className="mx-auto grid w-full max-w-[480px] grid-cols-[minmax(0,1fr)] gap-gap-lg px-4 py-6">
        {card}
      </div>
    );
  }
  return (
    <div className="mx-auto grid w-full max-w-[1320px] items-start gap-gap-lg px-4 py-5 md:px-6 lg:grid-cols-[440px_minmax(0,1fr)]">
      <div className="lg:sticky lg:top-4">{card}</div>
      <div className="min-w-0">{panel}</div>
    </div>
  );
}
