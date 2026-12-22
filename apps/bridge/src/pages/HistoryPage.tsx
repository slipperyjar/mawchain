/** `/history`: every transfer of this browser and of the connected chain wallet. */
import { History } from '../components/History.tsx';
import { PageHead } from '../components/PageHead.tsx';
import { DEGEN_NAME } from '../lib/networks.ts';

export function HistoryPage() {
  return (
    <div className="bridge-page bridge-page--narrow">
      <PageHead
        eyebrow={`${DEGEN_NAME} Bridge · history`}
        title="History"
        lead="Transfers sent from this browser first, then what the indexer saw for your wallet."
      />
      <History />
    </div>
  );
}
