/**
 * Token page `/t/:ta` (P13 §3): header with Open in, copy TA, watch, track creator and level alert;
 * risk line; chart with your trades, average entry and tracked wallets; trade panel and live
 * position on the right (a sticky trade bar and sheet on mobile); tabs below.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { Star, UserPlus } from 'lucide-react';
import { usePool, useTokenStats, useTrades } from '@degen/react';
import { ApiError } from '@degen/sdk';
import { isTA } from '@degen/sdk/address';
import {
  Button,
  CopyButton,
  EmptyState,
  ErrorState,
  IconButton,
  OpenIn,
  Sheet,
  Skeleton,
  TokenHeader,
  cleanText,
  useIsMobile,
} from '@degen/ui';
import { QuickBuy } from '../components/QuickBuy';
import { ChartPanel } from '../components/token/ChartPanel';
import { LevelAlertButton } from '../components/token/LevelAlertButton';
import { PositionPanel } from '../components/token/PositionPanel';
import { RiskLine } from '../components/token/RiskLine';
import { TokenTabs } from '../components/token/TokenTabs';
import { TradeBox } from '../components/token/TradeBox';
import { useTokenPositions } from '../data/positions';
import { positionView } from '../lib/position';
import { useSettings } from '../state/settings';
import { useTracked } from '../state/tracked';
import { useUi } from '../state/ui';
import { useWatchlist } from '../state/watchlist';
import { useTradeActions } from '../terminal/actions';
import { useTerminal, useTrading, useTradingAddresses } from '../terminal/context';

/** `ta` is null while the route holds something that is not a token address: nothing is read. */
function useLiveRouterState(ta: string | null, topPoolId: number | null, graduated: boolean) {
  const { source } = useTerminal();
  const { stats } = useTokenStats(ta);
  const { pool } = usePool(graduated ? topPoolId : null);
  useEffect(() => (ta ? source.holdToken(ta) : undefined), [ta, source]);
  useEffect(() => {
    if (ta && stats) source.ingestStats(ta, stats);
  }, [ta, stats, source]);
  useEffect(() => {
    if (!graduated || !topPoolId) return;
    return source.holdPool(topPoolId);
  }, [graduated, topPoolId, source]);
  useEffect(() => {
    if (pool) source.ingestPool(pool);
  }, [pool, source]);
  // the first click on this page (and the first one after graduation) quotes from memory
  useEffect(() => {
    if (ta) void source.warm(ta).catch(() => undefined);
  }, [ta, graduated, source]);
}

function MobileTradeBar({
  onMore,
  token,
}: {
  onMore: () => void;
  token: { ta: string; symbol: string; decimals: number };
}) {
  const presets = useSettings((s) => s.terminal.presets);
  const { sell } = useTradeActions();
  const st = useTrading();
  const openWallet = useUi((s) => s.openWallet);
  if (st.status !== 'unlocked')
    return (
      <div className="trade-bar">
        <Button variant="primary" block onClick={() => openWallet({ kind: 'manage' })}>
          {st.status === 'empty' ? 'Create trading wallet' : 'Unlock trading wallets'}
        </Button>
      </div>
    );
  return (
    <div className="trade-bar grid gap-1.5" data-testid="mobile-trade-bar">
      <div className="grid grid-cols-4 gap-1.5">
        {presets.buy.map((p, i) => (
          <QuickBuy key={i} token={token} preset={p} source="token" size="md" />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <Button
          variant="sell"
          className="preset-btn"
          onClick={(e) => sell(token, 5000, { source: 'token', t0: e.timeStamp })}
        >
          Sell 50%
        </Button>
        <Button
          variant="sell"
          className="preset-btn"
          onClick={(e) => sell(token, 10_000, { source: 'token', t0: e.timeStamp })}
        >
          Sell 100%
        </Button>
        <Button variant="secondary" className="preset-btn" onClick={onMore}>
          More
        </Button>
      </div>
    </div>
  );
}

export default function TokenPage() {
  const { ta } = useParams({ from: '/t/$ta' });
  const valid = isTA(ta);
  const { token, isLoading, error, refetch } = useTokenStats(valid ? ta : null);
  const mobile = useIsMobile();
  const setUi = useUi((s) => s.set);
  const tradeSheet = useUi((s) => s.tradeSheet);
  const addresses = useTradingAddresses();
  const positions = useTokenPositions(valid ? ta : null, addresses);
  const recent = useTrades(valid ? ta : null, { limit: 100 });
  const watched = useWatchlist((s) => s.tas.includes(ta));
  const toggleWatch = useWatchlist((s) => s.toggle);
  const trackCreator = useTracked((s) => s.add);
  const creatorTracked = useTracked((s) =>
    token?.creator ? s.wallets.some((w) => w.address === token.creator) : false,
  );
  const graduated = !!token && token.status !== 'curve';
  useLiveRouterState(valid ? ta : null, token?.stats.topPoolId ?? null, graduated);

  const symbol = token ? cleanText(token.symbol, 12) || 'TOKEN' : '';
  const decimals = token?.decimals ?? 6;
  useEffect(() => {
    if (!token?.ta) return;
    setUi({ current: { ta: token.ta, symbol, decimals } });
    return () => setUi({ current: null });
  }, [token?.ta, symbol, decimals, setUi]);

  // flash the panel when one of your trades in this token lands
  const [flash, setFlash] = useState<'buy' | 'sell' | null>(null);
  const lastSeen = useRef<string | null>(null);
  const newest = positions.trades[0];
  useEffect(() => {
    if (!newest) return;
    if (lastSeen.current !== null && lastSeen.current !== newest.id) setFlash(newest.side);
    lastSeen.current = newest.id;
  }, [newest]);
  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), 800);
    return () => clearTimeout(id);
  }, [flash]);

  const price = token?.stats.priceQuote ?? null;
  const view = useMemo(
    () => positionView(positions.total, price, decimals),
    [positions.total, price, decimals],
  );

  if (!valid)
    return (
      <div className="page">
        <EmptyState
          phrase="Not a token address."
          hint="Token addresses start with the chain prefix and are 32 bytes long."
        />
      </div>
    );
  if (error)
    return (
      <div className="page">
        {error instanceof ApiError && error.status === 404 ? (
          <EmptyState
            phrase="No such token."
            hint="It may not be indexed yet. Try again in a few seconds."
          />
        ) : (
          <ErrorState message="Token did not load" onRetry={() => void refetch()} />
        )}
      </div>
    );
  if (isLoading || !token)
    return (
      <div className="page grid gap-gap">
        <TokenHeader token={null} loading />
        <Skeleton height={380} />
      </div>
    );

  const tt = { ta, symbol, decimals };
  const side = (
    <>
      <TradeBox token={token} positions={positions.perWallet} flash={flash} />
      <PositionPanel
        symbol={symbol}
        decimals={decimals}
        price={price}
        total={positions.total}
        perWallet={positions.perWallet}
        pending={positions.pending.length}
      />
    </>
  );

  return (
    <div className="page grid gap-gap">
      <TokenHeader
        token={token}
        window="h1"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <CopyButton value={ta} label="Copy TA" toastText="Token address copied" size="sm" />
            <IconButton
              label={watched ? 'Remove from watchlist' : 'Add to watchlist'}
              pressed={watched}
              onClick={() => toggleWatch(ta)}
            >
              <Star size={16} strokeWidth={1.5} />
            </IconButton>
            {token.creator && (
              <Button
                size="sm"
                variant="ghost"
                icon={<UserPlus size={14} strokeWidth={1.5} />}
                disabled={creatorTracked}
                onClick={() => token.creator && trackCreator(token.creator, `Dev of ${symbol}`)}
              >
                {creatorTracked ? 'Creator tracked' : 'Track creator'}
              </Button>
            )}
            <LevelAlertButton token={token} />
          </div>
        }
      />
      <OpenIn ta={ta} origin={token.origin} status={token.status} current="trade" />
      <RiskLine risk={token.stats.risk} />
      <div className="token-grid">
        <div className="grid min-w-0 gap-gap">
          <ChartPanel
            token={token}
            mine={positions.trades}
            pending={positions.pending}
            recent={recent.trades}
            avgEntry={view.balance > 0n ? view.avgCost : null}
            height={mobile ? 300 : 420}
          />
          {mobile && (
            <PositionPanel
              symbol={symbol}
              decimals={decimals}
              price={price}
              total={positions.total}
              perWallet={positions.perWallet}
              pending={positions.pending.length}
            />
          )}
          <TokenTabs
            token={token}
            recent={recent.trades}
            recentLoading={recent.isLoading}
            recentError={recent.error}
            onMoreRecent={() => void recent.loadMore()}
            mine={positions.trades}
            pending={positions.pending}
          />
        </div>
        {!mobile && <aside className="token-side grid gap-gap">{side}</aside>}
      </div>
      {mobile && (
        <>
          <div className="trade-bar-spacer" aria-hidden />
          <MobileTradeBar token={tt} onMore={() => setUi({ tradeSheet: true })} />
          <Sheet
            open={tradeSheet}
            onClose={() => setUi({ tradeSheet: false })}
            title={`Trade $${symbol}`}
          >
            <TradeBox token={token} positions={positions.perWallet} flash={flash} />
          </Sheet>
        </>
      )}
    </div>
  );
}
