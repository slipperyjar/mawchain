/**
 * Coin page (P11 §3). Desktop: header → chart (mcap by default, 1s–1d) → Thread / Trades on the
 * left; trade panel → progress → creator fees → holders → info on the right. Mobile: header,
 * chart, progress, the Thread / Trades / Holders / Info tabs and a sticky Buy / Sell bar that
 * opens the trade panel in a sheet. Live: `token:{ta}`, `trades:{ta}`, `candles:{ta}:{tf}`.
 */
import { BRAND } from '@degen/config';
import {
  degenKeys,
  useCandles,
  useDegen,
  useHolders,
  useTokenStats,
  useTrades,
  useWallet,
} from '@degen/react';
import { ApiError, isTA } from '@degen/sdk';
import type { Timeframe, TokenWithStats, Trade } from '@degen/types';
import {
  Button,
  CandleChart,
  ErrorState,
  HolderBars,
  NotchedCard,
  RiskPanel,
  Sheet,
  Skeleton,
  LiveDot,
  SoundToggle,
  Switch,
  Tabs,
  TokenHeader,
  TradeFeed,
  baseToDec,
  cleanText,
  cn,
  formatCompact,
  playSound,
  useIsMobile,
  type ChartMarker,
  type ChartMode,
  type TradeSide,
} from '@degen/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DeployedBanner, HiddenBanner, LookalikeWarning } from '../components/token/Banners';
import { CreatorFees } from '../components/token/CreatorFees';
import { CurveProgress } from '../components/token/CurveProgress';
import { ReportDialog } from '../components/token/ReportDialog';
import { Thread } from '../components/token/Thread';
import { TokenInfo } from '../components/token/TokenInfo';
import { GraduatedPanel, TradeBox } from '../components/token/TradeBox';
import { useChainCurve, type ChainCurve } from '../hooks/useChainCurve';
import { useSocketStatus } from '../hooks/useSocketStatus';
import { useVerifiedTokens } from '../hooks/useVerifiedTokens';
import { errorLine } from '../lib/errors';
import { findLookalike } from '../lib/lookalike';
import { useSettings } from '../state/settings';
import { NotFoundPage } from './NotFoundPage';

const HOLDERS_SHOWN = 20;
type LeftTab = 'thread' | 'trades';
type MobileTab = 'thread' | 'trades' | 'holders' | 'info';

/** The curve completed (live stats or REST status): the panel switches to Swap / Terminal. */
export function isGraduated(token: Pick<TokenWithStats, 'status' | 'stats'>): boolean {
  return token.status !== 'curve' || token.stats.curve?.complete === true;
}

/** Own trades as chart markers: triangles with the token amount. */
export function tradeMarkers(trades: readonly Trade[], decimals: number): ChartMarker[] {
  return trades.map((t) => ({
    t: t.ts,
    side: t.side,
    label: `${t.side === 'buy' ? '+' : '−'}${formatCompact(baseToDec(t.tokenAmount, decimals))}`,
  }));
}

/** True once while the page is open when the curve flips to complete (EventGraduated). */
function useJustGraduated(graduated: boolean | null): boolean {
  const prev = useRef<boolean | null>(null);
  const [just, setJust] = useState(false);
  useEffect(() => {
    if (graduated === null) return;
    if (prev.current === false && graduated) setJust(true);
    prev.current = graduated;
  }, [graduated]);
  return just;
}

/** Radio click on each new trade while the page is open (sound off by default, 03 §5). */
function useTradeSound(trades: readonly Trade[]) {
  const last = useRef<string | null>(null);
  const head = trades[0]?.id ?? null;
  useEffect(() => {
    if (head && last.current && head !== last.current) playSound('click');
    if (head) last.current = head;
  }, [head]);
}

function Chart({ token }: { token: TokenWithStats }) {
  const [tf, setTf] = useState<Timeframe>('1m');
  const [mode, setMode] = useState<ChartMode>('mcap');
  const wallet = useWallet();
  const candles = useCandles(token.ta, tf);
  const mine = useTrades(wallet.address ? token.ta : null, {
    trader: wallet.address ?? undefined,
    limit: 100,
  });
  const live = useSocketStatus();
  const markers = useMemo(
    () => tradeMarkers(mine.trades, token.decimals),
    [mine.trades, token.decimals],
  );
  return (
    <CandleChart
      candles={candles.candles}
      timeframe={tf}
      onTimeframe={setTf}
      mode={mode}
      onModeChange={setMode}
      supply={baseToDec(token.totalSupply, token.decimals)}
      markers={markers}
      height={400}
      loading={candles.isLoading}
      error={candles.error ? errorLine(candles.error) : undefined}
      onRetry={() => void candles.refetch()}
      toolbarEnd={
        <>
          <span className="flex items-center gap-1.5 text-12 font-medium text-bone-dim">
            <LiveDot status={live === 'live' ? 'live' : 'reconnecting'} size="sm" />
            {live === 'live' ? 'Live' : 'Reconnecting'}
          </span>
          <SoundToggle />
        </>
      }
    />
  );
}

function TradesPanel({ token }: { token: TokenWithStats }) {
  const wallet = useWallet();
  const [onlyMine, setOnlyMine] = useState(false);
  const mine = onlyMine && wallet.address !== null;
  const feed = useTrades(token.ta, mine ? { trader: wallet.address ?? undefined } : {});
  useTradeSound(mine ? [] : feed.trades);
  return (
    <div className="grid gap-3">
      <Switch
        checked={onlyMine}
        onChange={setOnlyMine}
        label="Only my trades"
        disabled={!wallet.address}
      />
      <TradeFeed
        trades={feed.trades}
        tokenDecimals={token.decimals}
        tokenSymbol={cleanText(token.symbol, 12)}
        showMcap
        loading={feed.isLoading}
        error={feed.error ? errorLine(feed.error) : null}
        onRetry={() => void feed.refetch()}
        onEndReached={feed.hasMore ? () => void feed.loadMore() : undefined}
        height={460}
      />
    </div>
  );
}

function HoldersPanel({
  token,
  holders,
}: {
  token: TokenWithStats;
  holders: ReturnType<typeof useHolders>;
}) {
  return (
    <div className="grid gap-gap">
      <HolderBars
        holders={holders.holders}
        limit={HOLDERS_SHOWN}
        loading={holders.isLoading}
        error={holders.error ? errorLine(holders.error) : null}
        onRetry={() => void holders.refetch()}
      />
      <RiskPanel risk={token.stats.risk} />
    </div>
  );
}

/** Coin not in the indexer yet: right after a deploy, or the indexer lags the chain. */
function Indexing({ onRetry }: { onRetry: () => void }) {
  useEffect(() => {
    const id = setInterval(onRetry, 2_000);
    return () => clearInterval(id);
  }, [onRetry]);
  return (
    <div className="pump-page max-w-[720px]">
      <span className="flex items-center gap-2 text-14 font-medium text-bone">
        <LiveDot status="reconnecting" size="sm" />
        Syncing
      </span>
      <p className="m-0 text-16 text-bone-dim">
        The coin is on chain. The indexer is catching up, so this page opens in a few seconds.
      </p>
      <Skeleton height={56} />
      <Skeleton height={320} />
    </div>
  );
}

function TokenView({ token, chain }: { token: TokenWithStats; chain: ChainCurve | null }) {
  const ta = token.ta as string;
  const search = useSearch({ from: '/t/$ta' });
  const navigate = useNavigate({ from: '/t/$ta' });
  const { api } = useDegen();
  const wallet = useWallet();
  const qc = useQueryClient();
  const mobile = useIsMobile();
  const markReportedNsfw = useSettings((s) => s.markReportedNsfw);
  const holders = useHolders(ta, 100);
  const { verified } = useVerifiedTokens();
  const [showHidden, setShowHidden] = useState(false);
  const [left, setLeft] = useState<LeftTab>('thread');
  const [mtab, setMtab] = useState<MobileTab>('thread');
  const [sheet, setSheet] = useState<TradeSide | null>(null);
  const [reporting, setReporting] = useState(false);

  const graduated = isGraduated(token);
  const justGraduated = useJustGraduated(graduated);
  useEffect(() => {
    // EventGraduated: refetch the token so its status and pool id follow the chain.
    if (justGraduated) void qc.invalidateQueries({ queryKey: degenKeys.token(ta) });
  }, [justGraduated, qc, ta]);
  useEffect(() => {
    if (graduated) setSheet(null);
  }, [graduated]);

  const lookalike = useMemo(() => findLookalike(token, verified), [token, verified]);
  const isCreator = wallet.address !== null && wallet.address === token.creator;
  const poolId = token.stats.curve?.graduatedPoolId ?? chain?.graduatedPoolId ?? null;
  const accrued = chain?.creatorFeesAccrued ?? token.stats.curve?.creatorFeesAccrued ?? '0';

  if (token.hidden && !showHidden) {
    return (
      <div className="pump-page max-w-[720px]">
        <HiddenBanner onShow={() => setShowHidden(true)} />
      </div>
    );
  }

  const trade = graduated ? (
    <GraduatedPanel ta={ta} poolId={poolId} justGraduated={justGraduated} />
  ) : (
    <TradeBox token={token} chain={chain} defaultSide={sheet ?? undefined} />
  );
  const creatorFees =
    isCreator && token.creator ? (
      <CreatorFees ta={ta} creator={token.creator} accrued={accrued} />
    ) : null;
  const info = <TokenInfo token={token} onReport={() => setReporting(true)} />;
  const thread = <Thread ta={ta} creator={token.creator} holders={holders.holders} />;

  return (
    <div className={cn('pump-page max-w-[1320px]', mobile && !graduated && 'pb-40')}>
      {search.deployed === 1 && (
        <DeployedBanner
          ta={ta}
          symbol={token.symbol}
          name={token.name}
          onDismiss={() => void navigate({ search: {}, replace: true })}
        />
      )}
      {token.hidden && <HiddenBanner onShow={() => setShowHidden(true)} />}
      {lookalike && <LookalikeWarning hit={lookalike} />}
      <TokenHeader token={token} />

      <div className="grid gap-gap-lg lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 content-start gap-gap-lg">
          <Chart token={token} />
          {mobile ? (
            <>
              <CurveProgress curve={token.stats.curve} />
              {graduated && trade}
              <Tabs<MobileTab>
                label="Coin"
                fill
                value={mtab}
                onChange={setMtab}
                items={[
                  { id: 'thread', label: 'Thread', badge: token.replies ?? undefined },
                  { id: 'trades', label: 'Trades' },
                  { id: 'holders', label: 'Holders', badge: token.stats.holders },
                  { id: 'info', label: 'Info' },
                ]}
                renderPanel={(id) =>
                  id === 'thread' ? (
                    thread
                  ) : id === 'trades' ? (
                    <TradesPanel token={token} />
                  ) : id === 'holders' ? (
                    <HoldersPanel token={token} holders={holders} />
                  ) : (
                    <div className="grid gap-gap-lg">
                      {creatorFees}
                      {info}
                    </div>
                  )
                }
              />
            </>
          ) : (
            <Tabs<LeftTab>
              label="Activity"
              value={left}
              onChange={setLeft}
              items={[
                { id: 'thread', label: 'Thread', badge: token.replies ?? undefined },
                { id: 'trades', label: 'Trades' },
              ]}
              renderPanel={(id) => (id === 'thread' ? thread : <TradesPanel token={token} />)}
            />
          )}
        </div>

        {!mobile && (
          <aside className="grid content-start gap-gap-lg" aria-label="Trade and details">
            <NotchedCard strong>{trade}</NotchedCard>
            <NotchedCard title="Progress">
              <CurveProgress curve={token.stats.curve} />
            </NotchedCard>
            {creatorFees}
            <NotchedCard title="Holders">
              <HoldersPanel token={token} holders={holders} />
            </NotchedCard>
            <NotchedCard title="Info">{info}</NotchedCard>
          </aside>
        )}
      </div>

      {mobile && !graduated && (
        <>
          <div className="pump-trade-bar fixed inset-x-0 z-30 grid grid-cols-2 gap-2 p-3">
            <Button variant="buy" size="lg" block onClick={() => setSheet('buy')}>
              Buy
            </Button>
            <Button variant="sell" size="lg" block onClick={() => setSheet('sell')}>
              Sell
            </Button>
          </div>
          <Sheet
            open={sheet !== null}
            onClose={() => setSheet(null)}
            title={`Trade $${cleanText(token.symbol, 12)}`}
            eyebrow="On the curve"
          >
            {sheet && <TradeBox key={sheet} token={token} chain={chain} defaultSide={sheet} />}
          </Sheet>
        </>
      )}

      <ReportDialog
        open={reporting}
        what="coin"
        onClose={() => setReporting(false)}
        onSubmit={async ({ reason, note }) => {
          await api.report({ kind: 'token', id: ta, reason, ...(note ? { note } : {}) });
          if (reason === 'nsfw') markReportedNsfw(ta);
        }}
      />
    </div>
  );
}

export function TokenPage() {
  const { ta } = useParams({ from: '/t/$ta' });
  const valid = isTA(ta);
  const { token, error, isLoading, refetch } = useTokenStats(valid ? ta : null);
  const chain = useChainCurve(valid ? ta : null);
  const missing = error instanceof ApiError && error.status === 404;

  const symbol = token ? cleanText(token.symbol, 12) : null;
  const name = token ? cleanText(token.name, 32) : null;
  useEffect(() => {
    if (!symbol) return;
    document.title = `$${symbol} · ${name} · ${BRAND.short} Pump`;
    return () => {
      document.title = `${BRAND.short} Pump`;
    };
  }, [symbol, name]);

  if (!valid) return <NotFoundPage what="coin" />;
  if (token) return <TokenView token={token} chain={chain.curve} />;
  if (missing && (chain.curve || chain.isLoading))
    return <Indexing onRetry={() => void refetch()} />;
  if (missing) return <NotFoundPage what="coin" />;
  if (error) {
    return (
      <div className="pump-page max-w-[720px]">
        <ErrorState message={errorLine(error)} onRetry={() => void refetch()} />
      </div>
    );
  }
  return (
    <div className="pump-page max-w-[1320px]" aria-busy={isLoading}>
      <TokenHeader token={null} loading />
      <Skeleton height={400} />
    </div>
  );
}
