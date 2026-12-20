/** Live feed (P16 §1.5): "in the trench right now". Every row links to the app that owns it. */
import { DENOM } from '@degen/config';
import { formatAmount } from '@degen/sdk/core';
import {
  AddressLabel,
  EmptyState,
  LiveDot,
  SkeletonText,
  TimeAgo,
  TokenAvatar,
  cleanText,
  type LiveStatus,
} from '@degen/ui';
import { ArrowDownRight, ArrowUpRight, Award, Flame, Stamp } from 'lucide-react';
import { memo, useRef } from 'react';
import { useLiveFeed, type FeedItem } from '../data/feed.ts';
import { useNearViewport } from '../data/viewport.ts';

const KIND_LABEL: Record<FeedItem['kind'], string> = {
  launch: 'New coin',
  graduation: 'Graduated',
  trade: 'Large trade',
  mint: 'Mint',
};

function KindIcon({ item }: { item: FeedItem }) {
  const p = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const;
  if (item.kind === 'launch') return <Flame {...p} />;
  if (item.kind === 'graduation') return <Award {...p} />;
  if (item.kind === 'mint') return <Stamp {...p} />;
  return item.side === 'sell' ? <ArrowDownRight {...p} /> : <ArrowUpRight {...p} />;
}

function Row({ item }: { item: FeedItem }) {
  const subject = cleanText(item.subject, 24) || '???';
  const tone = item.kind === 'trade' ? (item.side === 'sell' ? 'down' : 'up') : 'bone';
  return (
    <li className={`hub-feed__row hub-feed__row--${item.kind}`}>
      <span className={`hub-feed__kind hub-tone--${tone}`}>
        <KindIcon item={item} />
        <span className="dg-mark hub-feed__kindlabel">
          {item.kind === 'trade' ? (item.side === 'sell' ? 'Sell' : 'Buy') : KIND_LABEL[item.kind]}
        </span>
      </span>
      <a className="hub-feed__main" href={item.href}>
        <TokenAvatar src={item.image} seed={item.seed} size={24} />
        <span className="hub-feed__subject">{item.kind === 'mint' ? subject : `$${subject}`}</span>
        {item.amount !== null && item.amount !== '0' && (
          <span className={`dg-mono hub-feed__amount hub-tone--${tone}`}>
            {formatAmount(item.amount, DENOM.exponent, { compact: true })}{' '}
            <span className="dg-unit">{DENOM.display}</span>
          </span>
        )}
      </a>
      <span className="hub-feed__actor">
        {item.actor ? (
          <AddressLabel address={item.actor} name={item.actorName} copy={false} />
        ) : null}
      </span>
      <TimeAgo ts={item.ts} className="hub-feed__time" />
    </li>
  );
}

export const LiveFeed = memo(function LiveFeed({ live }: { live: LiveStatus }) {
  const ref = useRef<HTMLElement>(null);
  const { items, ready } = useLiveFeed(useNearViewport(ref));
  return (
    <section ref={ref} className="hub-section hub-feed" aria-labelledby="feed-title">
      <header className="hub-section__head">
        <span className="dg-mark">UNIT-03</span>
        <h2 id="feed-title" className="hub-section__title">
          In the trench now
        </h2>
        <p className="hub-section__lede hub-feed__live">
          <LiveDot status={live} size="sm" /> New coins, graduations, large trades and mints, as
          they land.
        </p>
      </header>
      <div className="hub-feed__panel">
        {!ready ? (
          <SkeletonText lines={6} />
        ) : items.length === 0 ? (
          <EmptyState phrase="Radio silent. Waiting for the first trade." />
        ) : (
          <ul className="hub-feed__list" aria-live="polite" aria-relevant="additions">
            {items.map((it) => (
              <Row key={it.id} item={it} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
});
