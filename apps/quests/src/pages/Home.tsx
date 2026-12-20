/**
 * `/` (P17 §5): the season hero, the sign-in gate, the daily check-in and the quest grid by group.
 * The page reads `?ref=` and `?x=` once at load (kept in localStorage / shown in the gate) and
 * removes them from the address bar.
 */
import type { QuestView } from '@degen/types';
import { EmptyState, ErrorState, NotchedCard, SkeletonText, cleanText } from '@degen/ui';
import { useEffect, useState } from 'react';
import { DailyCard } from '../components/DailyCard.tsx';
import { Gate } from '../components/Gate.tsx';
import { QuestCard } from '../components/QuestCard.tsx';
import { SeasonHero } from '../components/SeasonHero.tsx';
import { useQuestsState } from '../lib/hooks.ts';
import { cleanUrl, readLaunch, type LaunchParams } from '../lib/launch.ts';
import { storeRef } from '../lib/ref.ts';
import { errorText } from '../lib/words.ts';

/** Groups in the order the server sorted the quests. */
export function groupQuests(quests: QuestView[]): Array<{ group: string; quests: QuestView[] }> {
  const out: Array<{ group: string; quests: QuestView[] }> = [];
  for (const q of quests) {
    if (q.verification === 'daily') continue;
    const last = out.find((g) => g.group === q.group);
    if (last) last.quests.push(q);
    else out.push({ group: q.group, quests: [q] });
  }
  return out;
}

const groupId = (g: string) => `group-${g.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

function useLaunch(): LaunchParams {
  const [launch] = useState(() => readLaunch(window.location.search));
  useEffect(() => {
    if (launch.ref) storeRef(launch.ref);
    const clean = cleanUrl(window.location.href);
    if (launch.ref || launch.x) window.history.replaceState(window.history.state, '', clean);
  }, [launch]);
  return launch;
}

export function HomePage() {
  const launch = useLaunch();
  const state = useQuestsState();
  const data = state.data;
  // server clock minus the local clock, so timers and countdowns follow the server
  const skew = data ? data.now - state.dataUpdatedAt : 0;
  const joined = !!data?.me;
  const daily = data?.quests.find((q) => q.verification === 'daily') ?? null;
  const groups = data ? groupQuests(data.quests) : [];

  return (
    <main className="qs-page">
      <SeasonHero
        season={data?.season ?? null}
        me={data?.me ?? null}
        skew={skew}
        loading={state.isPending}
      />
      <Gate joined={joined} xResult={launch.x} />
      {data?.me?.held && (
        <NotchedCard className="qs-note" role="status" data-testid="held-note">
          <p className="text-14 text-wait">
            Your on-chain quests are held for a manual review. Other quests still count.
          </p>
        </NotchedCard>
      )}
      {state.isPending ? (
        <NotchedCard>
          <SkeletonText lines={4} />
        </NotchedCard>
      ) : state.isError ? (
        <ErrorState
          message={errorText(state.error)}
          onRetry={() => void state.refetch()}
          retrying={state.isFetching}
        />
      ) : !data?.season ? (
        <EmptyState phrase="No season running." hint="Quests open when the next season starts." />
      ) : (
        <>
          {daily && <DailyCard quest={daily} me={data.me} joined={joined} skew={skew} />}
          {groups.length === 0 && <EmptyState seed="quests" hint="No quests in this season yet." />}
          {groups.map((g) => (
            <section key={g.group} className="qs-group" aria-labelledby={groupId(g.group)}>
              <h2 id={groupId(g.group)} className="qs-group__title">
                {cleanText(g.group, 40)}
                <span className="dg-mono text-12 text-bone-faint">
                  {g.quests.filter((q) => q.state === 'done').length}/{g.quests.length}
                </span>
              </h2>
              <div className="qs-grid">
                {g.quests.map((q) => (
                  <QuestCard key={q.id} quest={q} joined={joined} skew={skew} />
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </main>
  );
}
