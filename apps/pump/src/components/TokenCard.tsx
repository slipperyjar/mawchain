/**
 * A coin on the board (P11 §1) as a frosted glass card (03 §11.3): picture, name, ticker pill,
 * creator, age, market cap (digits roll), progress to graduation, reply count, and a 600 ms flash
 * in the side colour on a new trade (03 §5). The whole card is one link (stretched over the name);
 * the creator link sits above it.
 * Names, tickers and descriptions are untrusted: cleaned, rendered as text only.
 */
import { DENOM } from '@degen/config';
import type { TokenStats, TokenWithStats } from '@degen/types';
import {
  Badge,
  MonoValue,
  playSound,
  ProgressBar,
  TimeAgo,
  TokenAvatar,
  cleanText,
  cn,
  formatCompact,
} from '@degen/ui';
import { MessageSquare } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useLiveStats } from '../hooks/useLiveStats';
import type { FlashSide } from '../lib/live';
import { ProfileLink } from './ProfileLink';

export interface CardData {
  ta: string | null;
  symbol: string;
  name: string;
  image: string | null;
  description: string | null;
  creator: string | null;
  creatorName: string | null;
  createdAt: number;
  status: TokenWithStats['status'];
  mcapQuote: string;
  progressBps: number;
  complete: boolean;
  replies: number;
}

export function cardData(t: TokenWithStats, stats: TokenStats = t.stats): CardData {
  return {
    ta: t.ta,
    symbol: t.symbol,
    name: t.name,
    image: t.image,
    description: t.description,
    creator: t.creator,
    creatorName: t.creatorName,
    createdAt: t.createdAt,
    status: t.status,
    mcapQuote: stats.mcapQuote,
    progressBps: stats.curve?.progressBps ?? (t.status === 'curve' ? 0 : 10_000),
    complete: stats.curve?.complete ?? t.status !== 'curve',
    replies: t.replies ?? 0,
  };
}

export interface TokenCardViewProps {
  data: CardData;
  /** link target; null for the deploy preview */
  href: string | null;
  flash?: FlashSide | null;
  flashSeq?: number;
  /** slides in from the top (a new coin on the New tab) */
  fresh?: boolean;
  size?: 'md' | 'lg';
  /** marking top-right, e.g. "PREVIEW" */
  marking?: ReactNode;
  className?: string;
}

/** Pure card: used by the board (live) and the deploy form (preview). */
export function TokenCardView({
  data,
  href,
  flash = null,
  flashSeq = 0,
  fresh,
  size = 'md',
  marking,
  className,
}: TokenCardViewProps) {
  const symbol = cleanText(data.symbol, 12) || 'TICKER';
  const name = cleanText(data.name, 32) || 'Coin name';
  const about = data.description ? cleanText(data.description, 160) : '';
  const lg = size === 'lg';
  const avatar = lg ? 96 : 64;
  const title = (
    <span
      className={cn(
        'block truncate font-ui font-semibold tracking-tight text-bone',
        lg ? 'text-22' : 'text-18',
      )}
    >
      {name}
    </span>
  );
  return (
    <article
      className={cn('pump-card', href && 'pump-card--link', fresh && 'pump-slide-in', className)}
      aria-label={`${name} (${symbol})`}
    >
      {flash && (
        <span
          key={flashSeq}
          aria-hidden
          data-flash={flash}
          className={cn(
            'pointer-events-none absolute inset-0 -z-10',
            flash === 'buy' ? 'dg-flash--up' : 'dg-flash--down',
          )}
        />
      )}
      <div className="flex min-w-0 gap-3">
        <span className="pump-card__avatar">
          <TokenAvatar src={data.image} seed={data.ta ?? data.symbol} alt={symbol} size={avatar} />
        </span>
        <div className="grid min-w-0 flex-1 content-start gap-1">
          <div className="flex min-w-0 items-center gap-2">
            {href ? (
              <a
                href={href}
                className="min-w-0 no-underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
              >
                {title}
              </a>
            ) : (
              title
            )}
            {marking ?? (data.status !== 'curve' ? <Badge kind="GRADUATED" /> : null)}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-13">
            <span className="pump-ticker">${symbol}</span>
            {data.creator ? (
              <span className="flex min-w-0 items-center gap-1 text-bone-faint">
                by <ProfileLink address={data.creator} name={data.creatorName} />
              </span>
            ) : (
              <span className="text-bone-faint">by you</span>
            )}
            <span className="text-bone-faint" aria-hidden>
              ·
            </span>
            <TimeAgo ts={data.createdAt} className="text-bone-faint" />
          </div>
          {about && (
            <p className={cn('m-0 text-14 text-bone-dim', lg ? 'line-clamp-3' : 'line-clamp-2')}>
              {about}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-end justify-between gap-3">
        <span className="grid gap-0.5">
          <span className="pump-label">Market cap</span>
          <span className="flex items-baseline gap-1">
            <MonoValue roll className={cn('text-bone', lg ? 'text-22' : 'text-18')}>
              {formatCompact(data.mcapQuote)}
            </MonoValue>
            <span className="text-12 text-bone-dim">{DENOM.display}</span>
          </span>
        </span>
        <span
          className="flex items-center gap-1 text-13 text-bone-faint"
          title="Replies in the thread"
        >
          <MessageSquare size={14} strokeWidth={1.5} aria-hidden />
          <MonoValue tone="dim">{String(data.replies)}</MonoValue>
          <span className="sr-only">replies</span>
        </span>
      </div>
      <ProgressBar
        valueBps={data.progressBps}
        complete={data.complete}
        label="{pct} to graduation"
      />
    </article>
  );
}

/** Board card with live stats (WS `token:{ta}`, batched 250 ms). */
export function TokenCard({
  token,
  fresh,
  size,
  sound,
}: {
  token: TokenWithStats;
  fresh?: boolean;
  size?: 'md' | 'lg';
  /** radio click on each trade flash (only when trade sounds are on, 03 §5) */
  sound?: boolean;
}) {
  const live = useLiveStats(token.ta, token.stats);
  const lastSeq = useRef(live.flashSeq);
  useEffect(() => {
    if (sound && live.flashSeq > lastSeq.current) playSound('click');
    lastSeq.current = live.flashSeq;
  }, [sound, live.flashSeq]);
  return (
    <TokenCardView
      data={cardData(token, live.stats)}
      href={token.ta ? `/t/${token.ta}` : null}
      flash={live.flash}
      flashSeq={live.flashSeq}
      fresh={fresh}
      size={size}
    />
  );
}
