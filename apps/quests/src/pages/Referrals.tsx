/**
 * `/referrals` (P17 §5): my link (`?ref=CODE`, 02 §8), the rules and my invitees. An invitee
 * qualifies once their X account is old enough and they finish the required on-chain quests; the
 * server checks it and credits the inviter once per invitee.
 */
import type { Invitee } from '@degen/types';
import {
  AddressLabel,
  Badge,
  CopyButton,
  DataTable,
  EmptyState,
  ErrorState,
  Eyebrow,
  MonoValue,
  NotchedCard,
  SkeletonText,
  type Column,
} from '@degen/ui';
import { ExternalLink } from 'lucide-react';
import { LinkButton } from '../components/LinkButton.tsx';
import { useQuestsState, useReferrals } from '../lib/hooks.ts';
import { errorText } from '../lib/words.ts';
import { safeHandle } from './Leaderboard.tsx';

/** An X post intent with the referral link (no tracking, no API). */
export function shareUrl(link: string): string {
  const u = new URL('https://x.com/intent/post');
  u.searchParams.set(
    'text',
    'Running quests on the testnet. Tokens have no value, the trenches are open.',
  );
  u.searchParams.set('url', link);
  return u.toString();
}

export function ReferralsPage() {
  const state = useQuestsState();
  const joined = !!state.data?.me;
  const refs = useReferrals(joined);
  const data = refs.data;

  const columns: Array<Column<Invitee>> = [
    {
      id: 'who',
      header: 'Invitee',
      width: 'minmax(120px, 2fr)',
      cell: (r) => <AddressLabel address={r.address} copy={false} />,
    },
    {
      id: 'x',
      header: 'X',
      hideOnMobile: true,
      cell: (r) => <span className="text-bone-dim">{safeHandle(r.xHandle) ?? '—'}</span>,
    },
    {
      id: 'progress',
      header: 'On-chain',
      width: '72px',
      align: 'right',
      cell: (r) => (
        <MonoValue>
          {Math.min(r.onchainDone, data?.required ?? r.onchainDone)}/{data?.required ?? '—'}
        </MonoValue>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      width: '104px',
      align: 'right',
      cell: (r) =>
        r.status === 'qualified' ? (
          <Badge tone="up">QUALIFIED</Badge>
        ) : (
          <Badge tone="wait">PENDING</Badge>
        ),
    },
  ];

  return (
    <main className="qs-page">
      <header className="qs-head">
        <Eyebrow>Testnet campaign</Eyebrow>
        <h1 className="qs-page__title">Referrals</h1>
        <p className="qs-head__lead">Bring trenchers in. You score when they get to work.</p>
      </header>
      {state.isPending ? (
        <NotchedCard>
          <SkeletonText lines={3} />
        </NotchedCard>
      ) : !joined ? (
        <EmptyState
          phrase="No link yet."
          hint="Sign in and link X on the Quests page to get your link."
          action={<LinkButton to="/">Open quests</LinkButton>}
        />
      ) : refs.isError ? (
        <ErrorState
          message={errorText(refs.error)}
          onRetry={() => void refs.refetch()}
          retrying={refs.isFetching}
        />
      ) : !data ? (
        <NotchedCard>
          <SkeletonText lines={3} />
        </NotchedCard>
      ) : (
        <>
          <NotchedCard strong marking="MY LINK" data-testid="ref-link">
            <div className="flex flex-col gap-3">
              <p className="qs-link dg-mono text-14 text-bone">{data.link}</p>
              <div className="flex flex-wrap gap-2">
                <CopyButton value={data.link} label="Copy link" size="md" />
                <LinkButton
                  href={shareUrl(data.link)}
                  iconEnd={<ExternalLink size={14} strokeWidth={1.5} />}
                >
                  Post on X
                </LinkButton>
              </div>
            </div>
          </NotchedCard>
          <NotchedCard title="Rules">
            <ul className="qs-rules text-14 text-bone-dim">
              <li>
                An invitee counts once they finish{' '}
                <MonoValue className="text-bone">{data.required}</MonoValue> on-chain quests.
              </li>
              <li>
                Their X account must be{' '}
                <MonoValue className="text-bone">{data.minXAgeDays}</MonoValue>+ days old with{' '}
                <MonoValue className="text-bone">{data.minFollowers}</MonoValue>+ followers.
              </li>
              <li>
                You get <MonoValue className="text-bone">+{data.reward}</MonoValue> points per
                qualified invitee, once.
              </li>
              <li>
                The link binds when the invitee joins. It cannot be changed later, and self-invites
                do not count.
              </li>
            </ul>
          </NotchedCard>
          <section className="flex flex-col gap-3" aria-labelledby="invitees-title">
            <h2 id="invitees-title" className="qs-group__title">
              Invitees
              <span className="dg-mono text-12 text-bone-faint" data-testid="ref-qualified">
                {data.invitees.filter((i) => i.status === 'qualified').length}/
                {data.invitees.length} qualified
              </span>
            </h2>
            <DataTable
              label="Invitees"
              columns={columns}
              rows={data.invitees}
              rowKey={(r) => r.address}
              manualSort
              empty={
                <EmptyState
                  compact
                  phrase="Nobody yet."
                  hint="Share your link to bring someone in."
                />
              }
              height={560}
            />
          </section>
        </>
      )}
    </main>
  );
}
