/**
 * Portfolio (P13 §4): per trading wallet and in total — value, realized and unrealized PnL from the
 * indexer, the portfolio value in DEGEN over 24 h / 7 d, open positions with quick sell, the trade
 * history, and Sell all / Withdraw.
 */
import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { DENOM } from '@degen/config';
import { baseToDec, compareDec, toScaled, fromScaled } from '@degen/sdk/amount';
import { links } from '@degen/sdk/links';
import type { Address, Trade } from '@degen/types';
import {
  Amount,
  Button,
  Compact,
  DataTable,
  EmptyState,
  ErrorState,
  MonoValue,
  SegmentedControl,
  Skeleton,
  Sparkline,
  Tabs,
  TimeAgo,
  cleanText,
  cn,
  formatFull,
  shortHash,
  type Column,
} from '@degen/ui';
import { Dialog } from '../components/Dialog';
import { HotWalletNote } from '../components/HotWalletNote';
import { PositionsTable } from '../components/token/TokenTabs';
import { useValueHistory } from '../data/history';
import { useWalletTrades } from '../data/my-trades';
import { usePortfolios } from '../data/portfolio';
import type { HistoryRange } from '../lib/history';
import { useUi } from '../state/ui';
import { useTradeActions } from '../terminal/actions';
import { useTrading, useTradingAddresses } from '../terminal/context';

const SCALE = 6;
const sumDec = (list: readonly string[]) =>
  fromScaled(
    list.reduce((a, v) => a + toScaled(v, SCALE), 0n),
    SCALE,
  );

/** Totals stay exact below a million DEGEN and go compact above it; the tooltip keeps the full value. */
function StatValue({ value, tone }: { value: string; tone?: 'up' | 'down' }) {
  const digits = value.replace(/^-/, '').split('.')[0]?.length ?? 0;
  if (digits > 6) return <Compact value={value} suffix={DENOM.display} tone={tone} />;
  return (
    <MonoValue tone={tone}>
      {formatFull(value, 2)}
      <span className="dg-unit">{DENOM.display}</span>
    </MonoValue>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="panel grid gap-1.5 px-4 py-3">
      <span className="eyebrow">{label}</span>
      <span className="font-mono text-16 text-bone sm:text-22">{children}</span>
    </div>
  );
}

function ValueChart({ addresses }: { addresses: Address[] }) {
  const [range, setRange] = useState<HistoryRange>('24h');
  const q = useValueHistory(addresses, range);
  const points = q.data ?? [];
  const first = points[0]?.value;
  const last = points[points.length - 1]?.value;
  const change = first && last ? BigInt(last) - BigInt(first) : null;
  return (
    <section className="panel panel--pad grid gap-3" aria-label="Portfolio value">
      <header className="flex flex-wrap items-center gap-gap">
        <h2 className="panel-title">Value in {DENOM.display}</h2>
        {change !== null && (
          <Amount
            value={change}
            decimals={DENOM.exponent}
            symbol={DENOM.display}
            tone={change > 0n ? 'up' : change < 0n ? 'down' : 'dim'}
          />
        )}
        <SegmentedControl
          className="ml-auto"
          label="Range"
          size="sm"
          value={range}
          onChange={setRange}
          options={[
            { value: '24h', label: '24h' },
            { value: '7d', label: '7d' },
          ]}
        />
      </header>
      {q.isLoading ? (
        <Skeleton height={160} />
      ) : q.error ? (
        <ErrorState compact message="Value history did not load" onRetry={() => void q.refetch()} />
      ) : points.length < 2 ? (
        <EmptyState compact hint="Not enough history yet." />
      ) : (
        <Sparkline
          values={points.map((p) => baseToDec(p.value, DENOM.exponent))}
          width={800}
          height={160}
          className="h-40 w-full"
          label={`Portfolio value over ${range}`}
        />
      )}
      <p className="text-12 text-bone-faint">
        Rebuilt from your activity, fees and token candles. Up to 20 tokens per wallet are valued.
      </p>
    </section>
  );
}

function History({ addresses }: { addresses: Address[] }) {
  const trades = useWalletTrades(addresses, null);
  const st = useTrading();
  const portfolios = usePortfolios(addresses);
  const symbols = useMemo(() => {
    const m = new Map<string, { symbol: string; decimals: number }>();
    for (const v of portfolios.values())
      for (const p of v.portfolio?.positions ?? [])
        m.set(p.ta, { symbol: cleanText(p.symbol, 12), decimals: p.decimals });
    return m;
  }, [portfolios]);
  const rows = useMemo(() => {
    const all: Trade[] = [];
    for (const v of trades.values()) all.push(...(v.trades ?? []));
    return all.sort((a, b) => b.ts - a.ts);
  }, [trades]);
  const loading = [...trades.values()].some((v) => v.loading);
  const columns = useMemo<Array<Column<Trade>>>(
    () => [
      { id: 'age', header: 'Age', width: '72px', cell: (t) => <TimeAgo ts={t.ts} /> },
      {
        id: 'side',
        header: 'Side',
        width: '64px',
        cell: (t) => (
          <span className={cn('dg-mono', t.side === 'buy' ? 'text-up' : 'text-down')}>
            {t.side === 'buy' ? 'BUY' : 'SELL'}
          </span>
        ),
      },
      {
        id: 'token',
        header: 'Token',
        cell: (t) => (
          <Link to="/t/$ta" params={{ ta: t.ta }} className="text-bone hover:underline">
            {symbols.get(t.ta)?.symbol ?? `${t.ta.slice(0, 12)}…`}
          </Link>
        ),
      },
      {
        id: 'amount',
        header: 'Amount',
        align: 'right',
        hideOnMobile: true,
        cell: (t) => (
          <Amount value={t.tokenAmount} decimals={symbols.get(t.ta)?.decimals ?? 6} symbol={null} />
        ),
      },
      {
        id: 'quote',
        header: DENOM.display,
        align: 'right',
        cell: (t) => <Amount value={t.quoteAmount} decimals={DENOM.exponent} symbol={null} />,
      },
      {
        id: 'wallet',
        header: 'Wallet',
        hideOnMobile: true,
        cell: (t) => (
          <span className="text-bone-dim">
            {st.wallets.find((w) => w.address === t.trader)?.label ?? '—'}
          </span>
        ),
      },
      {
        id: 'tx',
        header: 'Tx',
        align: 'right',
        width: '96px',
        hideOnMobile: true,
        cell: (t) => (
          <a
            href={links().scan.tx(t.txHash)}
            className="font-mono text-12 text-bone-dim hover:text-bone"
            target="_blank"
            rel="noopener noreferrer"
          >
            {shortHash(t.txHash)}
          </a>
        ),
      },
    ],
    [symbols, st.wallets],
  );
  return (
    <DataTable
      label="Trade history"
      columns={columns}
      rows={rows}
      rowKey={(t) => t.id}
      loading={loading}
      empty={<EmptyState compact hint="No trades yet." />}
      height={420}
    />
  );
}

export default function PortfolioPage() {
  const st = useTrading();
  const all = useTradingAddresses();
  const [tab, setTab] = useState<string>('all');
  const selected = useMemo(
    () => (tab === 'all' ? all : st.wallets.filter((w) => w.id === tab).map((w) => w.address)),
    [tab, all, st.wallets],
  );
  const portfolios = usePortfolios(selected);
  const openWallet = useUi((s) => s.openWallet);
  const { sell } = useTradeActions();
  const [confirmAll, setConfirmAll] = useState(false);

  const totals = useMemo(() => {
    const ps = [...portfolios.values()].flatMap((v) => (v.portfolio ? [v.portfolio] : []));
    const native = ps.reduce((a, p) => a + BigInt(p.native), 0n);
    return {
      native,
      positions: sumDec(ps.map((p) => p.totals.valueQuote)),
      realized: sumDec(ps.map((p) => p.totals.realizedPnlQuote)),
      unrealized: sumDec(ps.map((p) => p.totals.unrealizedPnlQuote)),
      open: ps.flatMap((p) =>
        p.positions.filter((x) => BigInt(x.balance) > 0n).map((x) => ({ wallet: p.address, x })),
      ),
    };
  }, [portfolios]);
  const loading = [...portfolios.values()].some((v) => v.loading);

  if (st.status === 'loading')
    return (
      <div className="page">
        <Skeleton height={300} />
      </div>
    );
  if (st.wallets.length === 0)
    return (
      <div className="page grid gap-gap">
        <HotWalletNote />
        <EmptyState
          phrase="No trading wallet yet."
          hint="Create one to trade with one click and follow your PnL here."
          action={
            <Button variant="primary" onClick={() => openWallet({ kind: 'manage' })}>
              Create trading wallet
            </Button>
          }
        />
      </div>
    );

  const total = sumDec([baseToDec(totals.native, DENOM.exponent), totals.positions]);
  const singleId = tab === 'all' ? null : tab;

  return (
    <div className="page grid gap-gap">
      <div className="flex flex-wrap items-center gap-gap">
        <Tabs
          label="Wallet"
          value={tab}
          onChange={setTab}
          items={[
            { id: 'all', label: 'All wallets' },
            ...st.wallets.map((w) => ({ id: w.id, label: w.label })),
          ]}
        />
        <div className="ml-auto flex gap-2">
          <Button
            variant="sell"
            size="sm"
            disabled={totals.open.length === 0 || st.status !== 'unlocked'}
            onClick={() => setConfirmAll(true)}
            data-testid="sell-all"
          >
            Sell all
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={st.status !== 'unlocked'}
            onClick={() =>
              singleId
                ? openWallet({ kind: 'withdraw', walletId: singleId })
                : openWallet({ kind: 'manage' })
            }
          >
            Withdraw
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-gap md:grid-cols-4">
        <Stat label="Total value">{loading ? '…' : <StatValue value={total} />}</Stat>
        <Stat label="Cash">
          <Amount value={totals.native} decimals={DENOM.exponent} symbol={DENOM.display} />
        </Stat>
        <Stat label="Unrealized">
          <StatValue
            value={totals.unrealized}
            tone={compareDec(totals.unrealized, '0') >= 0 ? 'up' : 'down'}
          />
        </Stat>
        <Stat label="Realized">
          <StatValue
            value={totals.realized}
            tone={compareDec(totals.realized, '0') >= 0 ? 'up' : 'down'}
          />
        </Stat>
      </div>
      <ValueChart addresses={selected} />
      <section className="grid gap-2" aria-label="Positions">
        <h2 className="panel-title">Positions</h2>
        <PositionsTable only={selected} height={360} />
      </section>
      <section className="grid gap-2" aria-label="Trade history">
        <h2 className="panel-title">History</h2>
        <History addresses={selected} />
      </section>
      <Dialog
        open={confirmAll}
        onClose={() => setConfirmAll(false)}
        title="Sell every position?"
        size="sm"
        footer={
          <div className="flex w-full gap-2">
            <Button variant="ghost" onClick={() => setConfirmAll(false)}>
              Cancel
            </Button>
            <Button
              variant="sell"
              className="ml-auto"
              onClick={(e) => {
                for (const { wallet, x } of totals.open)
                  sell(
                    { ta: x.ta, symbol: cleanText(x.symbol, 12), decimals: x.decimals },
                    10_000,
                    {
                      source: 'portfolio',
                      t0: e.timeStamp,
                      wallets: [wallet as Address],
                    },
                  );
                setConfirmAll(false);
              }}
            >
              Sell {totals.open.length} position{totals.open.length === 1 ? '' : 's'}
            </Button>
          </div>
        }
      >
        <p className="text-14 text-bone-dim">
          Sends one market sell per position at your slippage, from{' '}
          {tab === 'all' ? 'every trading wallet' : 'this wallet'}.
        </p>
      </Dialog>
    </div>
  );
}
