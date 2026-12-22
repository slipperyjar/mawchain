import { CHAIN, DENOM } from '@degen/config';
import type { Candle, TokenWithStats, Trade } from '@degen/types';
import { Activity, Home, Plus, Rocket, User } from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEMO_CREATOR,
  NOW,
  demoCandles,
  demoHolders,
  demoQuote,
  demoSearch,
  demoToken,
  demoTrades,
} from '../fixtures/demo';
import type { ChartMarker, ChartMode } from '../src/components/chart-data';
import { AppShell } from '../src/components/chrome';
import { Badge, NotchedCard, Skeleton, StencilLabel } from '../src/components/feedback';
import { HolderBars, ProgressBar } from '../src/components/bars';
import { SoundToggle } from '../src/components/misc';
import { SegmentedControl, Tabs } from '../src/components/Tabs';
import { TradeFeed } from '../src/components/TradeFeed';
import {
  DEFAULT_PRESETS,
  TradePanel,
  type TradePresets,
  type TradeSubmitRequest,
} from '../src/components/TradePanel';
import { OpenIn, RiskPanel, TokenHeader } from '../src/components/token';
import { txToast } from '../src/components/tx';
import { ConnectWalletModal, WalletButton, type WalletId } from '../src/components/wallet';
import { compareDec, fromScaled, mulDec } from '../src/lib/decimal';
import { mulberry32 } from '../src/lib/hash';
import { cleanMultiline } from '../src/lib/sanitize';
import type { Density, Theme } from '../src/tokens';

// The chart (lightweight-charts) is the heaviest dependency: load it after first paint.
const CandleChart = lazy(() =>
  import('../src/components/CandleChart').then((m) => ({ default: m.CandleChart })),
);

/** Fixtures are pinned to NOW for stable snapshots; the demo page shifts them to the real clock. */
const SHIFT = Date.now() - NOW;
const TOKEN: TokenWithStats = { ...demoToken, createdAt: demoToken.createdAt + SHIFT };
const START_HEIGHT = 1_204_900;
const INITIAL_CANDLES = shiftCandles(demoCandles(180));
const INITIAL_STATS = {
  ...TOKEN.stats,
  priceQuote: INITIAL_CANDLES[INITIAL_CANDLES.length - 1]?.c ?? TOKEN.stats.priceQuote,
};
const LIVE_EVERY_MS = 3200;

const tabs = [
  { href: '#token', label: 'Home', icon: <Home size={20} strokeWidth={1.5} />, active: true },
  { href: '#create', label: 'Create', icon: <Plus size={20} strokeWidth={1.5} /> },
  { href: '#trades', label: 'Live', icon: <Activity size={20} strokeWidth={1.5} /> },
  { href: '#me', label: 'Profile', icon: <User size={20} strokeWidth={1.5} /> },
];

function shiftTrades(list: Trade[]): Trade[] {
  return list.map((t) => ({ ...t, ts: t.ts + SHIFT }));
}

function shiftCandles(list: Candle[]): Candle[] {
  return list.map((c) => ({ ...c, t: c.t + SHIFT }));
}

/** Folds a trade price into the candle series (Dec strings only, no float math). */
function applyTrade(cs: Candle[], price: string, ts: number, stepMs = 60_000): Candle[] {
  const last = cs[cs.length - 1];
  if (!last) return cs;
  if (ts - last.t >= stepMs) {
    const t = last.t + Math.floor((ts - last.t) / stepMs) * stepMs;
    return [...cs, { t, o: last.c, h: price, l: price, c: price, v: '0', n: 1 }];
  }
  const h = compareDec(price, last.h) > 0 ? price : last.h;
  const l = compareDec(price, last.l) < 0 ? price : last.l;
  return [...cs.slice(0, -1), { ...last, c: price, h, l, n: last.n + 1 }];
}

type Panel = 'trades' | 'holders';

export function DemoPage() {
  const [density, setDensity] = useState<Density>('comfort');
  const [theme, setTheme] = useState<Theme>(() =>
    new URLSearchParams(window.location.search).get('theme') === 'ink' ? 'ink' : 'glass',
  );
  const [account, setAccount] = useState<{ address: string; name: string | null } | null>(null);
  const [walletOpen, setWalletOpen] = useState(false);
  const [connecting, setConnecting] = useState<WalletId | null>(null);
  const [balances, setBalances] = useState({ quote: '250000000', token: '0' });
  const [slippage, setSlippage] = useState(100);
  const [presets, setPresets] = useState<TradePresets>(DEFAULT_PRESETS);
  const [mode, setMode] = useState<ChartMode>('price');
  const [panel, setPanel] = useState<Panel>('trades');
  const [trades, setTrades] = useState<Trade[]>(() => shiftTrades(demoTrades(60)));
  const [candles, setCandles] = useState<Candle[]>(INITIAL_CANDLES);
  const [markers, setMarkers] = useState<ChartMarker[]>([]);
  const [height, setHeight] = useState(START_HEIGHT);
  const [stats, setStats] = useState(INITIAL_STATS);

  // Simulated live feed: a new trade every few seconds walks the price from the last close.
  // The walk is in Dec strings (factor 0.9850…1.0170), so no float touches a price.
  const lastClose = candles[candles.length - 1]?.c ?? TOKEN.stats.priceQuote;
  const closeRef = useRef(lastClose);
  closeRef.current = lastClose;
  useEffect(() => {
    const rand = mulberry32(42);
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      const base = demoTrades(1, 500 + n)[0];
      if (!base) return;
      const factor = fromScaled(BigInt(9850 + Math.floor(rand() * 321)), 4);
      const price = mulDec(closeRef.current, factor);
      const ts = Date.now();
      const side = compareDec(factor, '1') >= 0 ? 'buy' : 'sell';
      const trade: Trade = {
        ...base,
        id: `live-${n}`,
        ts,
        height: START_HEIGHT + n,
        side,
        priceQuote: price,
      };
      setHeight(START_HEIGHT + n);
      setTrades((list) => [trade, ...list].slice(0, 300));
      setCandles((cs) => applyTrade(cs, price, ts));
      setStats((st) => ({ ...st, priceQuote: price }));
    }, LIVE_EVERY_MS);
    return () => window.clearInterval(id);
  }, []);

  const connect = useCallback((id: WalletId) => {
    setConnecting(id);
    window.setTimeout(() => {
      setConnecting(null);
      setWalletOpen(false);
      setAccount({ address: DEMO_CREATOR, name: 'sapper' });
    }, 700);
  }, []);

  const submit = useCallback(
    async (req: TradeSubmitRequest) => {
      const t = txToast.pending({
        description: `${req.side === 'buy' ? 'Buying' : 'Selling'} ${TOKEN.symbol} (demo)`,
      });
      await new Promise((r) => window.setTimeout(r, 900));
      const amountIn = BigInt(req.amountIn);
      const out = BigInt(req.quote.expectedOut);
      setBalances((b) =>
        req.side === 'buy'
          ? {
              quote: (BigInt(b.quote) - amountIn).toString(),
              token: (BigInt(b.token) + out).toString(),
            }
          : {
              quote: (BigInt(b.quote) + out).toString(),
              token: (BigInt(b.token) - amountIn).toString(),
            },
      );
      setMarkers((m) => [
        ...m,
        { t: Date.now(), side: req.side, label: req.side === 'buy' ? 'B' : 'S' },
      ]);
      t.confirmed({
        height: height + 1,
        hash: 'DE0000000000000000000000000000000000000000000000000000000000BEEF',
      });
    },
    [height],
  );

  const about = useMemo(() => cleanMultiline(TOKEN.description ?? ''), []);
  const curve = TOKEN.stats.curve;

  return (
    <AppShell
      app="pump"
      density={density}
      theme={theme}
      network={{ chainId: CHAIN.chainIds.testnet, height, status: 'live' }}
      search={demoSearch}
      tabs={tabs}
      nav={
        <>
          <a href="#token" aria-current="page">
            Board
          </a>
          <a href="#create">
            <Rocket size={14} strokeWidth={1.5} className="mr-1 inline" aria-hidden />
            Launch coin
          </a>
        </>
      }
      wallet={
        <WalletButton
          account={account}
          balance={account ? balances.quote : null}
          connecting={connecting !== null}
          onConnect={() => setWalletOpen(true)}
          onDisconnect={() => setAccount(null)}
        />
      }
    >
      <div id="token" className="mx-auto grid w-full max-w-[1320px] gap-gap-lg px-4 py-5 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StencilLabel tone="faint">UI kit demo · fake token page</StencilLabel>
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              label="Theme"
              size="sm"
              value={theme}
              onChange={setTheme}
              options={[
                { value: 'glass', label: 'Glass' },
                { value: 'ink', label: 'Ink' },
              ]}
            />
            <SegmentedControl
              label="Density"
              size="sm"
              value={density}
              onChange={setDensity}
              options={[
                { value: 'comfort', label: 'Comfort' },
                { value: 'dense', label: 'Dense' },
              ]}
            />
            <SoundToggle />
          </div>
        </div>

        <TokenHeader token={{ ...TOKEN, stats }} badges={<Badge kind="DEMO" />} />

        <div className="grid gap-gap md:grid-cols-[1fr_auto] md:items-center">
          {curve && <ProgressBar valueBps={curve.progressBps} complete={curve.complete} />}
          <OpenIn ta={TOKEN.ta ?? ''} origin={TOKEN.origin} status={TOKEN.status} current="pump" />
        </div>

        {/* Mobile order: chart → trade panel → activity → risk/about. Desktop: two columns. */}
        <div className="grid gap-gap-lg lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            <Suspense fallback={<Skeleton height={480} />}>
              <CandleChart
                candles={candles}
                timeframe="1m"
                mode={mode}
                onModeChange={setMode}
                supply={TOKEN.totalSupply}
                markers={markers}
                height={420}
                toolbarEnd={
                  <>
                    <Badge kind="DEMO" />
                    <StencilLabel tone="chem" dot>
                      LIVE
                    </StencilLabel>
                  </>
                }
              />
            </Suspense>
          </div>

          <aside className="lg:col-start-2 lg:row-start-1" aria-label="Trade">
            <NotchedCard strong marking={<Badge kind="DEMO" />}>
              <TradePanel
                token={TOKEN}
                connected={account !== null}
                onConnect={() => setWalletOpen(true)}
                balances={account ? balances : { quote: null, token: null }}
                onQuote={demoQuote}
                onSubmit={submit}
                slippageBps={slippage}
                onSlippageChange={setSlippage}
                presets={presets}
                onPresetsChange={setPresets}
                curveOnly
              />
            </NotchedCard>
          </aside>

          <section
            id="trades"
            aria-label="Activity"
            className="grid min-w-0 content-start gap-3 lg:col-start-1 lg:row-start-2"
          >
            <Tabs<Panel>
              label="Activity"
              value={panel}
              onChange={setPanel}
              items={[
                { id: 'trades', label: 'Trades', badge: trades.length },
                { id: 'holders', label: 'Holders', badge: TOKEN.stats.holders },
              ]}
              renderPanel={(id) =>
                id === 'trades' ? (
                  <TradeFeed
                    trades={trades}
                    tokenDecimals={TOKEN.decimals}
                    tokenSymbol={TOKEN.symbol}
                    height={460}
                  />
                ) : (
                  <HolderBars holders={demoHolders} />
                )
              }
            />
          </section>

          <div className="grid content-start gap-gap-lg lg:col-start-2 lg:row-start-2">
            <NotchedCard>
              <RiskPanel risk={TOKEN.stats.risk} />
            </NotchedCard>
            <NotchedCard title="About">
              <p className="m-0 whitespace-pre-line text-14 text-bone-dim">{about}</p>
              <p className="mark mt-3">
                Wallet connection on this page is simulated. Quotes use a fixed demo curve in{' '}
                {DENOM.display}.
              </p>
            </NotchedCard>
          </div>
        </div>
      </div>

      <ConnectWalletModal
        open={walletOpen}
        onClose={() => setWalletOpen(false)}
        onSelect={connect}
        connecting={connecting}
        availability={{ degen: true, keplr: true, leap: true }}
      />
    </AppShell>
  );
}
