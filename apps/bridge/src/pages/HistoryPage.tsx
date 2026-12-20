/** `/history`: every transfer of this browser and of the connected Degen wallet. */
import { History } from '../components/History.tsx';

export function HistoryPage() {
  return (
    <div className="bridge-page bridge-page--narrow">
      <h1 className="bridge-h1">History</h1>
      <History />
    </div>
  );
}
