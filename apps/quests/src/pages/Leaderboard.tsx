/** `/leaderboard` (P17 §5): the top 100 of the active season and my place. */
import type { LeaderRow } from '@degen/types';
import {
  AddressLabel,
  DataTable,
  EmptyState,
  Eyebrow,
  formatCount,
  MonoValue,
  NotchedCard,
  type Column,
} from '@degen/ui';
import { useLeaderboard, useSessionAddress } from '../lib/hooks.ts';
import { errorText } from '../lib/words.ts';

/** X handles are user data: keep only what X allows in a handle. */
export const safeHandle = (h: string | null): string | null => {
  const clean = h?.replace(/[^A-Za-z0-9_]/g, '').slice(0, 15) ?? '';
  return clean ? `@${clean}` : null;
};

export function LeaderboardPage() {
  const board = useLeaderboard();
  const me = useSessionAddress();
  const data = board.data;

  const columns: Array<Column<LeaderRow>> = [
    {
      id: 'rank',
      header: '#',
      width: '64px',
      cell: (r) => <MonoValue tone={r.rank <= 3 ? 'chem' : undefined}>{r.rank}</MonoValue>,
    },
    {
      id: 'who',
      header: 'Trencher',
      width: 'minmax(160px, 2fr)',
      cell: (r) => (
        <AddressLabel
          address={r.address}
          copy={false}
          label={r.address === me ? 'YOU' : undefined}
        />
      ),
    },
    {
      id: 'x',
      header: 'X',
      hideOnMobile: true,
      cell: (r) => <span className="text-bone-dim">{safeHandle(r.xHandle) ?? '—'}</span>,
    },
    {
      id: 'points',
      header: 'Points',
      align: 'right',
      width: '120px',
      cell: (r) => <MonoValue>{formatCount(r.points)}</MonoValue>,
    },
  ];

  return (
    <main className="qs-page">
      <header className="qs-head">
        <Eyebrow>Testnet campaign</Eyebrow>
        <h1 className="qs-page__title">Leaderboard</h1>
        <p className="qs-head__lead">
          {data?.season ? `${data.season.name}. ` : ''}Ties go to whoever got there first. Accounts
          under review are off the board until cleared.
        </p>
      </header>
      {me && data?.me && (
        <NotchedCard strong marking="MY PLACE" data-testid="my-place">
          <dl className="qs-hero__stats">
            <div>
              <dt>Rank</dt>
              <dd>
                <MonoValue>{data.me.rank ? `#${formatCount(data.me.rank)}` : '—'}</MonoValue>
              </dd>
            </div>
            <div>
              <dt>Points</dt>
              <dd>
                <MonoValue>{formatCount(data.me.points)}</MonoValue>
              </dd>
            </div>
          </dl>
        </NotchedCard>
      )}
      <DataTable
        label="Leaderboard"
        columns={columns}
        rows={data?.rows}
        rowKey={(r) => r.address}
        loading={board.isPending}
        error={board.isError ? errorText(board.error) : undefined}
        onRetry={() => void board.refetch()}
        manualSort
        empty={
          <EmptyState
            compact
            phrase={data && !data.season ? 'No season running.' : 'The board is empty.'}
            hint="Finish a quest to get on the board."
          />
        }
        height={720}
      />
    </main>
  );
}
