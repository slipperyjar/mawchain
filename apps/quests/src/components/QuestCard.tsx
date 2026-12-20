/**
 * One quest card (P17 §5): the states `todo / in progress (x/y) / verifying… / done` plus the timer,
 * review and cooldown states. GO opens the app through its canonical link (`?ref=quests`); Verify
 * asks the server to check. The browser never decides that a quest is done.
 */
import type { QuestView } from '@degen/types';
import {
  Badge,
  Button,
  Input,
  MonoValue,
  NotchedCard,
  ProgressBar,
  cleanText,
  useNow,
} from '@degen/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { useQuestsClient } from '../lib/context.ts';
import { LinkButton } from './LinkButton.tsx';
import { patchState, questKeys, useSessionAddress } from '../lib/hooks.ts';
import { errorText, formatCountdown } from '../lib/words.ts';

type Tone = 'up' | 'chem' | 'olive' | 'wait' | 'khaki';

function badgeOf(q: QuestView, now: number, verifying: boolean): { tone: Tone; text: string } {
  if (verifying) return { tone: 'chem', text: 'VERIFYING…' };
  switch (q.state) {
    case 'done':
      return { tone: 'up', text: 'DONE' };
    case 'review':
      return { tone: 'wait', text: 'REVIEW' };
    case 'cooldown':
      return { tone: 'khaki', text: 'COOLDOWN' };
    case 'progress':
      return q.target
        ? { tone: 'wait', text: `${q.progress ?? 0}/${q.target}` }
        : {
            tone: 'wait',
            text: q.verification === 'invite' ? `${q.count} QUALIFIED` : 'IN PROGRESS',
          };
    case 'open':
      return q.readyAt && q.readyAt > now
        ? { tone: 'wait', text: 'WAIT' }
        : { tone: 'chem', text: 'CLAIM' };
    default:
      return { tone: 'olive', text: 'TODO' };
  }
}

export interface QuestCardProps {
  quest: QuestView;
  /** the caller has a profile (signed in, X linked, joined) */
  joined: boolean;
  /** server clock minus the local clock */
  skew: number;
}

export function QuestCard({ quest, joined, skew }: QuestCardProps) {
  const client = useQuestsClient();
  const qc = useQueryClient();
  const addr = useSessionAddress();
  const now = useNow(1000) + skew;
  const [verifying, setVerifying] = useState(false);
  const [note, setNote] = useState<{ tone: 'up' | 'down' | 'dim'; text: string } | null>(null);
  const [url, setUrl] = useState('');

  const done = quest.state === 'done' && !quest.repeatable;
  const waiting = quest.state === 'open' && !!quest.readyAt && quest.readyAt > now;
  const canVerify =
    joined &&
    !done &&
    quest.state !== 'cooldown' &&
    quest.verification !== 'invite' &&
    quest.verification !== 'daily' &&
    (quest.verification !== 'timer' || (quest.state === 'open' && !waiting)) &&
    (quest.verification !== 'link' || url.trim() !== '');

  const verify = async () => {
    setVerifying(true);
    setNote(null);
    try {
      const r = await client.verify(
        quest.id,
        quest.verification === 'link' ? { url: url.trim() } : {},
      );
      patchState(qc, addr, { quest: r.quest, me: r.me });
      void qc.invalidateQueries({ queryKey: questKeys.leaderboard(addr) });
      if (r.outcome === 'credited') setNote({ tone: 'up', text: `+${r.credited} points.` });
      else if (r.outcome === 'already') setNote({ tone: 'dim', text: 'Already counted.' });
      else
        setNote({
          tone: 'dim',
          text: r.quest.target
            ? `Not done yet: ${r.quest.progress ?? 0} of ${r.quest.target}.`
            : 'Not done yet. Finish it, then verify again.',
        });
    } catch (e) {
      setNote({ tone: 'down', text: errorText(e) });
      void qc.invalidateQueries({ queryKey: questKeys.state(addr) });
    } finally {
      setVerifying(false);
    }
  };

  /** Timer quests: open the link in the click (popup blockers), then start the server timer. */
  const goTimer = () => {
    if (quest.action) window.open(quest.action, '_blank', 'noopener,noreferrer');
    if (!joined) return;
    client
      .open(quest.id)
      .then((v) => patchState(qc, addr, { quest: v }))
      .catch((e: unknown) => setNote({ tone: 'down', text: errorText(e) }));
  };

  const badge = badgeOf(quest, now, verifying);
  const external = quest.action && !quest.action.startsWith('/') ? quest.action : null;

  return (
    <NotchedCard
      as="article"
      strong={quest.state === 'open' && !waiting}
      className={`qs-card ${verifying ? 'qs-card--scan' : ''} ${done ? 'qs-card--done' : ''}`}
      data-testid={`quest-${quest.id}`}
      data-state={verifying ? 'verifying' : quest.state}
      aria-busy={verifying || undefined}
    >
      <header className="flex items-start gap-2">
        <h3 className="flex-1 text-16 font-semibold leading-tight text-bone">
          {cleanText(quest.title, 80)}
        </h3>
        <Badge tone={badge.tone}>{badge.text}</Badge>
      </header>
      <p className="text-14 text-bone-dim">{cleanText(quest.description, 400)}</p>
      <p className="dg-mono text-12 text-bone-faint">
        <span className="text-bone">+{quest.reward}</span> PTS
        {quest.verification === 'daily' && ' · ×STREAK'}
        {quest.verification === 'invite' && ' · PER INVITE'}
        {quest.verification === 'onchain' && ' · ON-CHAIN'}
      </p>
      {quest.state === 'progress' && quest.target ? (
        <ProgressBar
          size="sm"
          valueBps={Math.min(10_000, Math.floor(((quest.progress ?? 0) * 10_000) / quest.target))}
          label={`${quest.progress ?? 0}/${quest.target}`}
        />
      ) : null}
      {quest.verification === 'link' && joined && !done && (
        <Input
          aria-label={`Link to your post for ${cleanText(quest.title, 80)}`}
          placeholder="https://x.com/you/status/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
        />
      )}
      {waiting && quest.readyAt && (
        <p className="text-14 text-bone-dim">
          Claim in <MonoValue>{formatCountdown(quest.readyAt - now)}</MonoValue>
        </p>
      )}
      {!done && (
        <div className="qs-card__actions">
          {quest.verification === 'invite' ? (
            <LinkButton to="/referrals">Invite</LinkButton>
          ) : quest.verification === 'timer' ? (
            quest.state !== 'open' && (
              <Button
                variant="secondary"
                onClick={goTimer}
                disabled={!joined}
                iconEnd={<ExternalLink size={14} strokeWidth={1.5} />}
              >
                GO
              </Button>
            )
          ) : external ? (
            <LinkButton href={external} iconEnd={<ExternalLink size={14} strokeWidth={1.5} />}>
              GO
            </LinkButton>
          ) : null}
          {quest.verification !== 'invite' && quest.verification !== 'daily' && (
            <Button
              variant={quest.state === 'open' && !waiting ? 'primary' : 'secondary'}
              loading={verifying}
              disabled={!canVerify || verifying}
              onClick={() => void verify()}
            >
              {quest.verification === 'timer' ? 'Claim' : 'Verify'}
            </Button>
          )}
        </div>
      )}
      {verifying && (
        <p className="qs-verifying dg-mono text-12 text-chem" role="status">
          [ VERIFYING… ]
        </p>
      )}
      {note && (
        <p
          className={`text-14 ${note.tone === 'up' ? 'text-up' : note.tone === 'down' ? 'text-down' : 'text-bone-dim'}`}
          role={note.tone === 'down' ? 'alert' : 'status'}
        >
          {note.text}
        </p>
      )}
    </NotchedCard>
  );
}
