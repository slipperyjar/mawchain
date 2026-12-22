/**
 * Bottom tabs of the token page (P13 §3): Trades (all / mine / tracked / dev), Holders (tags, %,
 * PnL of the top), Top traders, Dev (the creator's other tokens: graduated or dead, max mcap) and
 * Positions (all your positions, quick sell).
 */
import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { DENOM } from '@degen/config';
import { useHolders, useTopTraders, useTrades } from '@degen/react';
import type { Address, Holder, Position, TokenWithStats, TopTrader, Trade } from '@degen/types';
import {
  AddressLabel,
  Amount,
  Badge,
  Button,
  Compact,
  DataTable,
  EmptyState,
  ErrorState,
  SegmentedControl,
  Tabs,
  TimeAgo,
  TokenAvatar,
  TradeFeed,
  cleanText,
  compareDec,
  formatPct,
  type Column,
  type TrackedLabel,
} from '@degen/ui';
import { devOutcome, devSummary, maxMcap } from '../../lib/dev';
import { priceOf } from '../../lib/position';
import { tagOf } from '../../lib/tracker';
import { usePortfolios } from '../../data/portfolio';
import { useTracked } from '../../state/tracked';
import { useTradeActions } from '../../terminal/actions';
import { useTerminal, useTrading, useTradingAddresses } from '../../terminal/context';
import type { PendingTrade } from '../../trade/pending';

type TabId = 'trades' | 'holders' | 'top' | 'dev' | 'positions';
type FeedMode = 'all' | 'mine' | 'tracked' | 'dev';

export interface TokenTabsProps {
  token: TokenWithStats;
  /** trades of everyone (live), shared with the chart */
  recent: Trade[];
  recentLoading: boolean;
  recentError: Error | null;
  onMoreRecent: () => void;
  mine: Trade[];
  pending: readonly PendingTrade[];
}

/** An optimistic trade as a feed row (until the indexer's trade replaces it). */
export function pendingAsTrade(p: PendingTrade, decimals: number, label: string): Trade {
  return {
    id: p.id,
    height: 0,
    txHash: p.txHash ?? '',
    ts: p.ts,
    ta: p.ta,
    venue: p.venue,
    poolId: null,
    side: p.side,
    trader: p.wallet,
    traderName: `${label} · pending`,
    tokenAmount: p.tokenAmount,
    quoteAmount: p.quoteAmount,
    priceQuote: priceOf(BigInt(p.quoteAmount), BigInt(p.tokenAmount), decimals),
    mcapQuote: '0',
    app: 'trade',
    tags: [],
  };
}

function useTrackedLabels(): Record<Address, TrackedLabel> {
  const wallets = useTracked((s) => s.wallets);
  return useMemo(
    () =>
      Object.fromEntries(
        wallets.map((w) => [
          w.address,
          { label: w.label || `${w.address.slice(0, 10)}…`, tag: tagOf(w) },
        ]),
      ),
    [wallets],
  );
}

function TradesTab({
  token,
  recent,
  recentLoading,
  recentError,
  onMoreRecent,
  mine,
  pending,
}: TokenTabsProps) {
  const [mode, setMode] = useState<FeedMode>('all');
  const tracked = useTrackedLabels();
  const st = useTrading();
  const creator = token.creator;
  const dev = useTrades(mode === 'dev' && creator ? token.ta : null, {
    trader: creator ?? undefined,
  });
  const symbol = cleanText(token.symbol, 12) || 'TOKEN';
  const labelOf = (a: Address) => st.wallets.find((w) => w.address === a)?.label ?? 'You';
  const optimistic = useMemo(
    () => pending.map((p) => pendingAsTrade(p, token.decimals, labelOf(p.wallet))),
    // labels change rarely; pending carries the rest
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pending, token.decimals, st.wallets],
  );
  const rows = useMemo(() => {
    switch (mode) {
      case 'mine':
        return [...optimistic, ...mine];
      case 'tracked':
        return recent.filter((t) => tracked[t.trader]);
      case 'dev':
        return dev.trades;
      default:
        return [...optimistic, ...recent];
    }
  }, [mode, optimistic, mine, recent, tracked, dev.trades]);
  return (
    <div className="grid gap-2">
      <SegmentedControl
        label="Trades filter"
        size="sm"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'all', label: 'All' },
          { value: 'mine', label: 'Mine' },
          { value: 'tracked', label: 'Tracked' },
          { value: 'dev', label: 'Dev', disabled: !creator },
        ]}
      />
      <TradeFeed
        trades={rows}
        tokenDecimals={token.decimals}
        tokenSymbol={symbol}
        showMcap
        tracked={tracked}
        loading={mode === 'dev' ? dev.isLoading : mode === 'mine' ? false : recentLoading}
        error={
          mode === 'dev'
            ? dev.error
              ? 'Trades did not load'
              : null
            : recentError
              ? 'Trades did not load'
              : null
        }
        onRetry={() => (mode === 'dev' ? void dev.refetch() : onMoreRecent())}
        onEndReached={
          mode === 'all' || mode === 'tracked'
            ? onMoreRecent
            : mode === 'dev'
              ? () => void dev.loadMore()
              : undefined
        }
        height={420}
      />
    </div>
  );
}

function HoldersTab({ token }: { token: TokenWithStats }) {
  const { holders, isLoading, error, refetch } = useHolders(token.ta, 100);
  const { traders } = useTopTraders(token.ta, 50);
  const tracked = useTrackedLabels();
  const pnl = useMemo(() => new Map(traders.map((t) => [t.address, t.pnlQuote])), [traders]);
  const columns = useMemo<Array<Column<Holder & { rank: number }>>>(
    () => [
      {
        id: 'rank',
        header: '#',
        width: '44px',
        cell: (h) => <span className="font-mono text-bone-dim">{h.rank}</span>,
      },
      {
        id: 'holder',
        header: 'Holder',
        width: 'minmax(180px, 2fr)',
        cell: (h) => (
          <span className="inline-flex items-center gap-1.5">
            <AddressLabel
              address={h.address}
              name={h.name}
              tag={tracked[h.address]?.tag ?? null}
              copy
            />
            {h.tags.map((t) => (
              <Badge
                key={t}
                tone={t === 'creator' ? 'bone' : t === 'curve' || t === 'pool' ? 'olive' : 'wait'}
              >
                {t.toUpperCase()}
              </Badge>
            ))}
          </span>
        ),
      },
      {
        id: 'pct',
        header: '%',
        align: 'right',
        sort: (a, b) => compareDec(a.pct, b.pct),
        cell: (h) => <span className="font-mono">{formatPct(h.pct, 2)}</span>,
      },
      {
        id: 'bal',
        header: 'Balance',
        align: 'right',
        hideOnMobile: true,
        cell: (h) => <Amount value={h.balance} decimals={token.decimals} symbol={null} />,
      },
      {
        id: 'pnl',
        header: 'PnL',
        align: 'right',
        cell: (h) => {
          const v = pnl.get(h.address);
          if (!v) return <span className="text-bone-faint">—</span>;
          return (
            <Compact
              value={v}
              suffix={DENOM.display}
              tone={compareDec(v, '0') >= 0 ? 'up' : 'down'}
            />
          );
        },
      },
    ],
    [token.decimals, pnl, tracked],
  );
  return (
    <DataTable
      label="Holders"
      columns={columns}
      rows={holders.map((h, i) => ({ ...h, rank: i + 1 }))}
      rowKey={(h) => h.address}
      loading={isLoading}
      error={error ? 'Holders did not load' : undefined}
      onRetry={() => void refetch()}
      height={420}
    />
  );
}

function TopTradersTab({ token }: { token: TokenWithStats }) {
  const { traders, isLoading, error, refetch } = useTopTraders(token.ta, 50);
  const tracked = useTrackedLabels();
  const columns = useMemo<Array<Column<TopTrader>>>(
    () => [
      {
        id: 'trader',
        header: 'Trader',
        width: 'minmax(160px, 2fr)',
        cell: (t) => (
          <AddressLabel
            address={t.address}
            name={t.name}
            tag={tracked[t.address]?.tag ?? null}
            copy
          />
        ),
      },
      {
        id: 'bought',
        header: 'Bought',
        align: 'right',
        hideOnMobile: true,
        cell: (t) => <Compact value={t.boughtQuote} suffix={DENOM.display} />,
      },
      {
        id: 'sold',
        header: 'Sold',
        align: 'right',
        hideOnMobile: true,
        cell: (t) => <Compact value={t.soldQuote} suffix={DENOM.display} />,
      },
      {
        id: 'pnl',
        header: 'PnL',
        align: 'right',
        sort: (a, b) => compareDec(a.pnlQuote, b.pnlQuote),
        sortDescFirst: true,
        cell: (t) => (
          <Compact
            value={t.pnlQuote}
            suffix={DENOM.display}
            tone={compareDec(t.pnlQuote, '0') >= 0 ? 'up' : 'down'}
          />
        ),
      },
      {
        id: 'bal',
        header: 'Holds',
        align: 'right',
        cell: (t) => <Amount value={t.balance} decimals={token.decimals} symbol={null} />,
      },
      {
        id: 'n',
        header: 'Trades',
        align: 'right',
        width: '72px',
        hideOnMobile: true,
        cell: (t) => <span className="font-mono">{t.trades}</span>,
      },
    ],
    [token.decimals, tracked],
  );
  return (
    <DataTable
      label="Top traders"
      columns={columns}
      rows={traders}
      rowKey={(t) => t.address}
      loading={isLoading}
      error={error ? 'Top traders did not load' : undefined}
      onRetry={() => void refetch()}
      height={420}
    />
  );
}

function DevTab({ token }: { token: TokenWithStats }) {
  const { api } = useTerminal();
  const creator = token.creator;
  const add = useTracked((s) => s.add);
  const isTracked = useTracked((s) =>
    creator ? s.wallets.some((w) => w.address === creator) : false,
  );
  const q = useQuery({
    queryKey: ['trade', 'created', creator ?? ''],
    queryFn: ({ signal }) => api.created(creator as Address, signal),
    enabled: !!creator,
    staleTime: 60_000,
  });
  const now = Date.now();
  const rows = useMemo(() => (q.data ?? []).filter((t) => t.ta !== token.ta), [q.data, token.ta]);
  const sum = devSummary(q.data ?? [], now, token.ta);
  const columns = useMemo<Array<Column<TokenWithStats>>>(
    () => [
      {
        id: 'token',
        header: 'Token',
        width: 'minmax(160px, 2fr)',
        cell: (t) => (
          <Link
            to="/t/$ta"
            params={{ ta: t.ta ?? '' }}
            className="inline-flex items-center gap-2 text-bone hover:underline"
          >
            <TokenAvatar src={t.image} seed={t.ta ?? t.denom} size={20} />
            <span className="font-ui">{cleanText(t.symbol, 12)}</span>
          </Link>
        ),
      },
      {
        id: 'outcome',
        header: 'Outcome',
        cell: (t) => {
          const o = devOutcome(t, now);
          return o === 'graduated' ? (
            <Badge kind="GRADUATED" />
          ) : o === 'dead' ? (
            <Badge tone="down">DEAD</Badge>
          ) : (
            <Badge kind="ON CURVE" />
          );
        },
      },
      {
        id: 'max',
        header: 'Max mcap',
        align: 'right',
        sort: (a, b) => compareDec(maxMcap(a), maxMcap(b)),
        sortDescFirst: true,
        cell: (t) => <Compact value={maxMcap(t)} suffix={DENOM.display} />,
      },
      {
        id: 'mcap',
        header: 'Mcap now',
        align: 'right',
        hideOnMobile: true,
        cell: (t) => <Compact value={t.stats.mcapQuote} suffix={DENOM.display} />,
      },
      {
        id: 'age',
        header: 'Age',
        align: 'right',
        width: '80px',
        cell: (t) => <TimeAgo ts={t.createdAt} />,
      },
    ],
    [now],
  );
  if (!creator) return <EmptyState compact hint="This token has no creator address." />;
  if (q.error)
    return (
      <ErrorState
        compact
        message="Creator's tokens did not load"
        onRetry={() => void q.refetch()}
      />
    );
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-gap text-13">
        <AddressLabel address={creator} name={token.creatorName} copy />
        <span className="text-bone-dim">
          {sum.total} other token{sum.total === 1 ? '' : 's'}:{' '}
          <span className="text-up">{sum.graduated} graduated</span>,{' '}
          <span className="text-down">{sum.dead} dead</span>, {sum.live} live
        </span>
        <Button
          size="sm"
          variant="secondary"
          className="ml-auto"
          disabled={isTracked}
          onClick={() => add(creator, `Dev of ${cleanText(token.symbol, 12)}`)}
        >
          {isTracked ? 'Tracked' : 'Track creator'}
        </Button>
      </div>
      <DataTable
        label="Creator's tokens"
        columns={columns}
        rows={rows}
        rowKey={(t) => t.ta ?? t.denom}
        loading={q.isLoading}
        height={360}
      />
    </div>
  );
}

interface PosRow {
  key: string;
  wallet: Address;
  label: string;
  p: Position;
}

export function PositionsTable({
  height = 420,
  only,
}: {
  height?: number;
  only?: readonly Address[];
}) {
  const all = useTradingAddresses();
  const addresses = only ?? all;
  const st = useTrading();
  const portfolios = usePortfolios(addresses);
  const { sell } = useTradeActions();
  const rows = useMemo<PosRow[]>(() => {
    const out: PosRow[] = [];
    for (const [a, v] of portfolios)
      for (const p of v.portfolio?.positions ?? [])
        if (BigInt(p.balance) > 0n)
          out.push({
            key: `${a}:${p.ta}`,
            wallet: a,
            label: st.wallets.find((w) => w.address === a)?.label ?? a.slice(0, 10),
            p,
          });
    return out.sort((x, y) => compareDec(y.p.valueQuote, x.p.valueQuote));
  }, [portfolios, st.wallets]);
  const loading = [...portfolios.values()].some((v) => v.loading);
  const columns = useMemo<Array<Column<PosRow>>>(
    () => [
      {
        id: 'token',
        header: 'Token',
        width: 'minmax(120px, 1.5fr)',
        cell: (r) => (
          <Link
            to="/t/$ta"
            params={{ ta: r.p.ta }}
            className="inline-flex items-center gap-2 text-bone hover:underline"
          >
            <TokenAvatar src={r.p.image} seed={r.p.ta} size={20} />
            <span className="font-ui">{cleanText(r.p.symbol, 12)}</span>
          </Link>
        ),
      },
      {
        id: 'wallet',
        header: 'Wallet',
        hideOnMobile: true,
        cell: (r) => <span className="text-bone-dim">{r.label}</span>,
      },
      {
        id: 'value',
        header: 'Value',
        align: 'right',
        sort: (a, b) => compareDec(a.p.valueQuote, b.p.valueQuote),
        sortDescFirst: true,
        cell: (r) => <Compact value={r.p.valueQuote} suffix={DENOM.display} />,
      },
      {
        id: 'upnl',
        header: 'uPnL',
        align: 'right',
        cell: (r) => (
          <Compact
            value={r.p.unrealizedPnlQuote}
            suffix={DENOM.display}
            tone={compareDec(r.p.unrealizedPnlQuote, '0') >= 0 ? 'up' : 'down'}
          />
        ),
      },
      {
        id: 'rpnl',
        header: 'rPnL',
        align: 'right',
        hideOnMobile: true,
        cell: (r) => (
          <Compact
            value={r.p.realizedPnlQuote}
            suffix={DENOM.display}
            tone={compareDec(r.p.realizedPnlQuote, '0') >= 0 ? 'up' : 'down'}
          />
        ),
      },
      {
        id: 'act',
        header: 'Sell',
        align: 'right',
        width: '132px',
        cell: (r) => {
          const tok = { ta: r.p.ta, symbol: cleanText(r.p.symbol, 12), decimals: r.p.decimals };
          return (
            <span className="inline-flex gap-1">
              <Button
                size="sm"
                variant="sell"
                onClick={(e) => {
                  e.stopPropagation();
                  sell(tok, 5000, { source: 'positions', t0: e.timeStamp, wallets: [r.wallet] });
                }}
              >
                50%
              </Button>
              <Button
                size="sm"
                variant="sell"
                onClick={(e) => {
                  e.stopPropagation();
                  sell(tok, 10_000, { source: 'positions', t0: e.timeStamp, wallets: [r.wallet] });
                }}
              >
                All
              </Button>
            </span>
          );
        },
      },
    ],
    [sell],
  );
  if (addresses.length === 0) return <EmptyState compact hint="No trading wallet yet." />;
  return (
    <DataTable
      label="Your positions"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.key}
      loading={loading}
      empty={
        <EmptyState compact hint={`No open positions. Buy something with ${DENOM.display}.`} />
      }
      height={height}
    />
  );
}

export function TokenTabs(props: TokenTabsProps) {
  const [tab, setTab] = useState<TabId>('trades');
  return (
    <Tabs
      label="Token data"
      value={tab}
      onChange={setTab}
      items={[
        { id: 'trades', label: 'Trades' },
        { id: 'holders', label: 'Holders', badge: props.token.stats.holders || undefined },
        { id: 'top', label: 'Top traders' },
        { id: 'dev', label: 'Dev' },
        { id: 'positions', label: 'Positions' },
      ]}
      renderPanel={(id) =>
        id === 'trades' ? (
          <TradesTab {...props} />
        ) : id === 'holders' ? (
          <HoldersTab token={props.token} />
        ) : id === 'top' ? (
          <TopTradersTab token={props.token} />
        ) : id === 'dev' ? (
          <DevTab token={props.token} />
        ) : (
          <PositionsTable />
        )
      }
    />
  );
}
