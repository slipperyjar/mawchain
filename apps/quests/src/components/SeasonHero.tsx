/** The season hero (P17 §5): name, a countdown to the end, my points and rank, the honesty line. */
import type { QuestSeason, QuestsMe } from '@degen/types';
import { GlassBackdrop, MonoValue, Skeleton, StencilLabel, formatCount, useNow } from '@degen/ui';
import { Link } from '@tanstack/react-router';
import { formatCountdown } from '../lib/words.ts';

export function SeasonHero({
  season,
  me,
  skew,
  loading = false,
}: {
  season: QuestSeason | null;
  me: QuestsMe | null;
  skew: number;
  /** the state is still loading: say nothing about the season yet */
  loading?: boolean;
}) {
  const now = useNow(1000) + skew;
  const notStarted = !!season && now < season.startsAt;
  const left = season ? (notStarted ? season.startsAt : season.endsAt) - now : 0;
  return (
    <section
      className="qs-hero dg-glass-host"
      aria-labelledby="season-title"
      aria-busy={loading || undefined}
    >
      <GlassBackdrop variant="hero" />
      <div className="flex flex-wrap items-center gap-2">
        <StencilLabel tone="chem" dot={!!season?.active}>
          {season?.active ? 'LIVE' : loading ? 'LOADING' : 'STANDBY'}
        </StencilLabel>
        <StencilLabel>TESTNET CAMPAIGN</StencilLabel>
      </div>
      <h1 id="season-title" className="qs-hero__title">
        {season ? season.name : loading ? 'Season' : 'No season running'}
      </h1>
      {season ? (
        <p className="text-14 text-bone-dim">
          {season.active ? 'Ends in ' : notStarted ? 'Starts in ' : 'Season over. '}
          {(season.active || notStarted) && (
            <MonoValue data-testid="season-countdown" className="text-bone">
              {formatCountdown(left)}
            </MonoValue>
          )}
        </p>
      ) : loading ? (
        <Skeleton width={180} height={16} />
      ) : (
        <p className="text-14 text-bone-dim">The next season starts soon.</p>
      )}
      <dl className="qs-hero__stats">
        <div>
          <dt>My points</dt>
          <dd data-testid="my-points">
            <MonoValue>{me ? formatCount(me.points) : '—'}</MonoValue>
          </dd>
        </div>
        <div>
          <dt>My rank</dt>
          <dd data-testid="my-rank">
            <MonoValue>{me?.rank ? `#${formatCount(me.rank)}` : '—'}</MonoValue>{' '}
            <Link to="/leaderboard" className="text-12 text-chem">
              Board
            </Link>
          </dd>
        </div>
        <div>
          <dt>Daily streak</dt>
          <dd>
            <MonoValue>{me ? `${me.streak}d` : '—'}</MonoValue>
          </dd>
        </div>
      </dl>
      <p className="text-12 text-bone-faint">
        Points track testnet participation. They have no promised value and are not a token.
      </p>
    </section>
  );
}
