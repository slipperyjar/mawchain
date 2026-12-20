/** `/graduated` — recent moves from the curve into pools, live over `pulse:migrated` (P12 §1). */
import { usePulse } from '@degen/react';
import type { TokenWithStats } from '@degen/types';
import { TokenListView } from '../components/TokenListView';
import type { AgeColumn } from '../components/TokenTable';
import { usePageTitle } from '../lib/title';

const GRADUATED_AT: AgeColumn = {
  header: 'Graduated',
  ts: (t: TokenWithStats) => t.stats.curve?.graduatedAt ?? t.createdAt,
};

export default function Graduated() {
  usePageTitle('Graduated');
  const pulse = usePulse('migrated');
  return (
    <div className="page grid gap-gap">
      <header className="flex flex-col gap-1">
        <h1 className="text-22 font-semibold text-bone">Graduated</h1>
        <p className="text-13 text-bone-dim">
          Curves that sold out and moved their liquidity into a pool, newest first.
        </p>
      </header>
      <TokenListView
        label="Recently graduated"
        rows={pulse.tokens}
        loading={pulse.isLoading}
        error={pulse.error}
        onRetry={() => void pulse.refetch()}
        ranked={false}
        defaultWindow="h1"
        windowTitle="Stats"
        ageColumn={GRADUATED_AT}
        empty={<p className="py-6 text-center text-14 text-bone-dim">No graduations yet.</p>}
      />
    </div>
  );
}
