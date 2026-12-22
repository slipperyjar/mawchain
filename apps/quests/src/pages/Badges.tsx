/**
 * `/badges` (P17 §5): the season badges with their criteria and a Claim button. The server checks
 * the criteria and mints a soulbound NFT (x/nftlaunch `MsgAdminMint`) to the signed-in address; a
 * claim is idempotent, so pressing it twice never mints twice.
 */
import type { BadgeView } from '@degen/types';
import {
  Badge,
  Button,
  cleanText,
  EmptyState,
  ErrorState,
  Eyebrow,
  formatCount,
  links,
  MonoValue,
  NotchedCard,
  SkeletonText,
} from '@degen/ui';
import { Check, ExternalLink, Minus } from 'lucide-react';
import { useState } from 'react';
import { LinkButton } from '../components/LinkButton.tsx';
import { useBadges, useClaimBadge, useQuestsState } from '../lib/hooks.ts';
import { errorText } from '../lib/words.ts';

function statusOf(b: BadgeView): { tone: 'up' | 'chem' | 'wait' | 'down' | 'olive'; text: string } {
  switch (b.claim?.status) {
    case 'minted':
      return { tone: 'up', text: 'MINTED' };
    case 'queued':
    case 'sending':
      return { tone: 'wait', text: 'MINTING…' };
    case 'failed':
      return { tone: 'down', text: 'FAILED' };
    default:
      return b.eligible ? { tone: 'chem', text: 'EARNED' } : { tone: 'olive', text: 'LOCKED' };
  }
}

function BadgeCard({ badge, joined }: { badge: BadgeView; joined: boolean }) {
  const claim = useClaimBadge();
  const [error, setError] = useState<string | null>(null);
  const status = statusOf(badge);
  const busy = badge.claim?.status === 'queued' || badge.claim?.status === 'sending';
  const canClaim = joined && badge.eligible && (!badge.claim || badge.claim.status === 'failed');
  const title = cleanText(badge.title, 60);

  const run = () => {
    setError(null);
    claim.mutate(badge.id, { onError: (e) => setError(errorText(e)) });
  };

  return (
    <NotchedCard
      as="article"
      strong={canClaim}
      className="qs-badge"
      data-testid={`badge-${badge.id}`}
      data-status={badge.claim?.status ?? (badge.eligible ? 'eligible' : 'locked')}
    >
      {/^https?:\/\//.test(badge.image) && (
        <img
          className="qs-badge__art"
          src={badge.image}
          alt=""
          width={160}
          height={160}
          loading="lazy"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <header className="flex items-start gap-2">
          <h2 className="flex-1 text-16 font-semibold leading-tight text-bone">{title}</h2>
          <Badge tone={status.tone}>{status.text}</Badge>
        </header>
        <p className="text-14 text-bone-dim">{cleanText(badge.description, 300)}</p>
        <ul className="qs-criteria" aria-label={`What ${title} needs`}>
          {badge.criteria.map((c) => (
            <li key={c.key} data-ok={c.ok}>
              {c.ok ? (
                <Check size={14} strokeWidth={1.5} className="text-up" aria-label="done" />
              ) : (
                <Minus
                  size={14}
                  strokeWidth={1.5}
                  className="text-bone-faint"
                  aria-label="not yet"
                />
              )}
              <span className="flex-1">{cleanText(c.label, 80)}</span>
              <MonoValue tone={c.ok ? 'up' : 'dim'}>
                {formatCount(Math.min(c.have, c.need))}/{formatCount(c.need)}
              </MonoValue>
            </li>
          ))}
        </ul>
        <div className="qs-card__actions">
          {badge.claim?.status === 'minted' ? (
            badge.claim.txHash && (
              <LinkButton
                href={links().scan.tx(badge.claim.txHash)}
                iconEnd={<ExternalLink size={14} strokeWidth={1.5} />}
              >
                View mint
              </LinkButton>
            )
          ) : (
            <Button
              variant={canClaim ? 'primary' : 'secondary'}
              disabled={!canClaim || claim.isPending}
              loading={claim.isPending || busy}
              onClick={run}
            >
              {badge.claim?.status === 'failed' ? 'Try again' : busy ? 'Minting' : 'Claim'}
            </Button>
          )}
        </div>
        {badge.claim?.status === 'failed' && (
          <p className="text-14 text-down" role="alert">
            The mint did not go through. Try again.
          </p>
        )}
        {error && (
          <p className="text-14 text-down" role="alert">
            {error}
          </p>
        )}
      </div>
    </NotchedCard>
  );
}

export function BadgesPage() {
  const state = useQuestsState();
  const badges = useBadges();
  const joined = !!state.data?.me;

  return (
    <main className="qs-page">
      <header className="qs-head">
        <Eyebrow>Testnet campaign</Eyebrow>
        <h1 className="qs-page__title">Badges</h1>
        <p className="qs-head__lead">
          Season badges are soulbound NFTs: they land in your wallet and cannot be sent or sold.
        </p>
      </header>
      {!joined && !state.isPending && (
        <NotchedCard className="qs-note">
          <p className="text-14 text-bone-dim">
            Sign in and link X on the Quests page to claim badges.
          </p>
          <LinkButton to="/" size="sm">
            Open quests
          </LinkButton>
        </NotchedCard>
      )}
      {badges.isPending ? (
        <NotchedCard>
          <SkeletonText lines={4} />
        </NotchedCard>
      ) : badges.isError ? (
        <ErrorState
          message={errorText(badges.error)}
          onRetry={() => void badges.refetch()}
          retrying={badges.isFetching}
        />
      ) : badges.data.length === 0 ? (
        <EmptyState
          phrase="No badges this season."
          hint="Badges show up when a season is running."
        />
      ) : (
        <div className="qs-badges">
          {badges.data.map((b) => (
            <BadgeCard key={b.id} badge={b} joined={joined} />
          ))}
        </div>
      )}
    </main>
  );
}
