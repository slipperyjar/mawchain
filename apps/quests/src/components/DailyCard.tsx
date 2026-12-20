/**
 * The daily check-in (P17 §3): one per UTC day, the reward grows with the streak (the server
 * computes the multiplier and the amount; the browser only asks to check in).
 */
import type { QuestView, QuestsMe } from '@degen/types';
import { Badge, Button, MonoValue, NotchedCard, cleanText, useNow } from '@degen/ui';
import { useState } from 'react';
import { useCheckIn } from '../lib/hooks.ts';
import { errorText, formatCountdown } from '../lib/words.ts';

export interface DailyCardProps {
  quest: QuestView;
  me: QuestsMe | null;
  joined: boolean;
  skew: number;
}

export function DailyCard({ quest, me, joined, skew }: DailyCardProps) {
  const now = useNow(1000) + skew;
  const checkIn = useCheckIn();
  const [note, setNote] = useState<string | null>(null);
  const done = me?.checkedInToday ?? quest.state === 'done';
  const next = done && quest.readyAt ? quest.readyAt - now : null;

  const run = () => {
    setNote(null);
    checkIn.mutate(undefined, {
      onSuccess: (r) =>
        setNote(
          r.outcome === 'credited'
            ? `+${r.credited} points. Streak ${r.streak}d.`
            : `Already checked in today. Streak ${r.streak}d.`,
        ),
    });
  };

  return (
    <NotchedCard
      as="section"
      strong={joined && !done}
      className="qs-daily"
      data-testid={`quest-${quest.id}`}
      data-state={done ? 'done' : 'todo'}
      aria-labelledby="daily-title"
    >
      <header className="flex items-start gap-2">
        <h2 id="daily-title" className="flex-1 text-16 font-semibold leading-tight text-bone">
          {cleanText(quest.title, 80)}
        </h2>
        <Badge tone={done ? 'up' : 'chem'}>{done ? 'DONE TODAY' : 'OPEN'}</Badge>
      </header>
      <p className="text-14 text-bone-dim">{cleanText(quest.description, 400)}</p>
      <div className="qs-daily__row">
        <p className="dg-mono text-12 text-bone-faint">
          <span className="text-bone">+{quest.reward}</span> PTS BASE · STREAK{' '}
          <span className="text-bone" data-testid="daily-streak">
            {me ? `${me.streak}D` : '—'}
          </span>
        </p>
        {done ? (
          next !== null && (
            <p className="text-14 text-bone-dim">
              Next in <MonoValue>{formatCountdown(next)}</MonoValue>
            </p>
          )
        ) : (
          <Button variant="primary" loading={checkIn.isPending} disabled={!joined} onClick={run}>
            Check in
          </Button>
        )}
      </div>
      {note && (
        <p className="text-14 text-up" role="status">
          {note}
        </p>
      )}
      {checkIn.error && (
        <p className="text-14 text-down" role="alert">
          {errorText(checkIn.error)}
        </p>
      )}
    </NotchedCard>
  );
}
