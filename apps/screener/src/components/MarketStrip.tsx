/**
 * Top of the main page (P12 §1): network totals for 24 h and the "Top boosted" strip. Boosts are a
 * testnet display mechanic and never change trending; the strip says so.
 */
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Zap } from 'lucide-react';
import { DENOM } from '@degen/config';
import type { BoostedToken } from '@degen/types';
import { Badge, Change, Compact, NotchedCard, Skeleton, TokenAvatar, Tooltip } from '@degen/ui';
import { cleanText } from '@degen/sdk/core';
import { useBoosts, useMarketStats } from '../data/tokens';

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-[132px] flex-1 flex-col gap-1 border border-line bg-mud-900 px-3 py-2">
      <span className="mark">{label}</span>
      <span className="font-mono tabular text-18 text-bone">{children}</span>
    </div>
  );
}

export function MarketStats() {
  const { data, isLoading, isError } = useMarketStats();
  if (isLoading)
    return (
      <div className="strip" aria-busy>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} height={58} width={160} />
        ))}
      </div>
    );
  if (isError || !data) return null;
  return (
    <section className="strip" aria-label="Network, last 24 hours">
      <Tile label="Volume 24h">
        <Compact value={data.volumeQuote} suffix={DENOM.display} />
      </Tile>
      <Tile label="Trades 24h">
        <Compact value={data.trades} />
      </Tile>
      <Tile label="Traders 24h">
        <Compact value={data.traders} />
      </Tile>
      <Tile label="New tokens 24h">
        <Compact value={data.newTokens} />
      </Tile>
      <Tile label="Graduated 24h">
        <Compact value={data.graduated} />
      </Tile>
    </section>
  );
}

function BoostChip({ b }: { b: BoostedToken }) {
  const t = b.token;
  if (!t.ta) return null;
  return (
    <Link
      to="/t/$ta"
      params={{ ta: t.ta }}
      className="flex shrink-0 items-center gap-2 border border-line bg-mud-900 px-2 py-1 hover:border-line-strong"
    >
      <TokenAvatar src={t.image} seed={t.ta} alt="" size={20} />
      <span className="font-mono text-13 text-bone">{cleanText(t.symbol, 12) || '???'}</span>
      <Change value={t.stats.change.h1} />
      <Tooltip content={`Boost score ${b.boostScore} (decays over 24 h)`}>
        <span className="inline-flex items-center gap-1 font-mono text-12 text-chem">
          <Zap size={12} strokeWidth={1.5} aria-hidden />
          <Compact value={b.boostScore} />
        </span>
      </Tooltip>
    </Link>
  );
}

export function TopBoosted() {
  const { data } = useBoosts(12);
  if (!data || data.length === 0) return null;
  return (
    <NotchedCard
      flush
      title={
        <span className="flex items-center gap-2">
          <Badge kind="BOOSTED" />
          <span className="text-14">Top boosted</span>
        </span>
      }
      actions={<span className="mark">Boosts never affect trending</span>}
    >
      <div className="strip px-3 pb-3">
        {data.map((b) => (
          <BoostChip key={b.token.ta} b={b} />
        ))}
      </div>
    </NotchedCard>
  );
}
