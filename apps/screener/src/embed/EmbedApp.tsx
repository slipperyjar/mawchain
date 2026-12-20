/**
 * `/embed/:ta?tf=15m&mode=mcap&theme=dark` (P12 §3): only the chart and a mini header, the
 * "via Degen Screener" caption and the testnet line. Framed by any site (`frame-ancestors *`).
 */
import { useEffect, useState } from 'react';
import { DENOM } from '@degen/config';
import { links } from '@degen/sdk/links';
import type { Timeframe } from '@degen/types';
import {
  CandleChart,
  Change,
  Compact,
  EmptyState,
  ErrorState,
  Price,
  TokenAvatar,
  cleanText,
  type ChartMode,
} from '@degen/ui';
import { EMBED_TIMEFRAMES, type EmbedParams } from '../lib/embed';
import { impliedSupply } from '../lib/metrics';
import { useEmbedCandles, useEmbedClients, useEmbedToken } from './useEmbedData';

export function EmbedApp({ params }: { params: EmbedParams }) {
  if (!params.ta)
    return (
      <div className="grid h-full place-items-center">
        <EmptyState compact phrase="No such token." hint="The embed link needs a token address." />
      </div>
    );
  return <EmbedChart ta={params.ta} initialTf={params.tf} initialMode={params.mode} />;
}

/** Chart height follows the iframe height (header and footer take ~74 px). */
function useChartHeight(chrome = 74, min = 160): number {
  const [h, setH] = useState(() => Math.max(min, window.innerHeight - chrome));
  useEffect(() => {
    const on = () => setH(Math.max(min, window.innerHeight - chrome));
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [chrome, min]);
  return h;
}

function EmbedChart({
  ta,
  initialTf,
  initialMode,
}: {
  ta: string;
  initialTf: Timeframe;
  initialMode: ChartMode;
}) {
  const { api, ws } = useEmbedClients();
  const [tf, setTf] = useState<Timeframe>(initialTf);
  const [mode, setMode] = useState<ChartMode>(initialMode);
  const t = useEmbedToken(api, ws, ta);
  const c = useEmbedCandles(api, ws, ta, tf);
  const height = useChartHeight();
  const page = links().screener.token(ta);
  const symbol = t.token ? cleanText(t.token.symbol, 12) || '???' : '';

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-line px-2.5 py-1.5">
        {t.token ? (
          <>
            <TokenAvatar src={t.token.image} seed={ta} alt="" size={22} />
            <a
              href={page}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate font-semibold text-bone hover:text-chem"
            >
              {symbol}
            </a>
            <Price value={t.token.stats.priceQuote} roll />
            <span className="text-12 text-bone-faint">{DENOM.display}</span>
            <Change value={t.token.stats.change.h24} />
            <span className="ml-auto hidden text-12 text-bone-dim sm:inline">
              MCap <Compact value={t.token.stats.mcapQuote} suffix={DENOM.display} />
            </span>
          </>
        ) : t.error ? (
          <span className="text-13 text-down">Token unavailable</span>
        ) : (
          <span className="mark">Loading…</span>
        )}
      </header>
      <main className="min-h-0 flex-1">
        {t.error && !t.token ? (
          <div className="grid h-full place-items-center">
            <ErrorState compact message={t.error.message} onRetry={t.retry} />
          </div>
        ) : (
          <CandleChart
            candles={c.candles}
            timeframe={tf}
            onTimeframe={setTf}
            timeframes={[...EMBED_TIMEFRAMES]}
            mode={mode}
            onModeChange={setMode}
            supply={t.token ? impliedSupply(t.token) : null}
            height={height}
            loading={c.loading}
            error={c.error ? c.error.message : undefined}
            onRetry={c.retry}
          />
        )}
      </main>
      <footer className="flex items-center justify-between gap-2 border-t border-line px-2.5 py-1 text-12">
        <span className="mark">Testnet · Tokens have no value</span>
        <a
          href={page}
          target="_blank"
          rel="noopener noreferrer"
          className="text-bone-dim underline-offset-4 hover:text-chem hover:underline"
        >
          via Degen Screener
        </a>
      </footer>
    </div>
  );
}
