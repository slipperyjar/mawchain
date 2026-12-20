/**
 * Home (P08 §2.2): the balance card (native balance, both address spellings, quick actions), then
 * Tokens / NFTs / Activity.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Globe,
  Landmark,
  Tag,
} from 'lucide-react';
import { DENOM } from '@degen/config';
import {
  degenKeys,
  useActivity,
  useBalance,
  useBalances,
  useDegen,
  useName,
  useNftCollection,
  usePortfolio,
} from '@degen/react';
import { formatName } from '@degen/sdk';
import type { Activity, NftItem, Position, TokenWithStats } from '@degen/types';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  SkeletonText,
  Tabs,
  TimeAgo,
  TokenAvatar,
  TokenLabel,
  cleanText,
  createLinks,
  safeHttpUrl,
  shortHash,
} from '@degen/ui';
import { AddressPair } from '../address.tsx';
import { useAccount, useView } from '../context.tsx';
import { DecValue, DenomAmount, Num, shortDenom, useDenomMeta } from '../format.tsx';

type HomeTab = 'tokens' | 'nfts' | 'activity';

export function Home() {
  const account = useAccount();
  const [tab, setTab] = useState<HomeTab>('tokens');
  const address = account?.address ?? null;
  const { balance, isLoading } = useBalance(DENOM.base, address);
  const { name } = useName(address);
  if (!account) return null;
  return (
    <div className="wl-stack" data-testid="home">
      <section className="wl-wallet-card" aria-label="Balance">
        <span className="wl-wallet-card__glass" aria-hidden />
        <div className="wl-wallet-card__top">
          <span className="wl-wallet-card__acct">{cleanText(account.name)}</span>
          {name && <span className="wl-wallet-card__name">{formatName(name)}</span>}
        </div>
        <div className="wl-balance__value" data-testid="native-balance">
          {isLoading && balance === null ? (
            <span className="wl-balance__loading" role="status" aria-label="Loading balance" />
          ) : (
            <Num value={balance ?? '0'} decimals={DENOM.exponent} />
          )}
        </div>
        <AddressPair
          address={account.address}
          className="wl-wallet-card__addr"
          testId="home-address"
        />
        <nav className="wl-quick" aria-label="Quick actions">
          <QuickLink
            to="/send"
            label="Send"
            primary
            icon={<ArrowUpRight size={18} strokeWidth={1.5} />}
          />
          <QuickLink
            to="/receive"
            label="Receive"
            primary
            icon={<ArrowDownLeft size={18} strokeWidth={1.5} />}
          />
          <QuickLink
            to="/swap"
            label="Swap"
            icon={<ArrowLeftRight size={18} strokeWidth={1.5} />}
          />
          <QuickLink to="/stake" label="Stake" icon={<Landmark size={18} strokeWidth={1.5} />} />
          <QuickLink to="/names" label="Names" icon={<Tag size={18} strokeWidth={1.5} />} />
          <QuickLink to="/sites" label="Sites" icon={<Globe size={18} strokeWidth={1.5} />} />
        </nav>
      </section>
      <Tabs<HomeTab>
        label="Holdings"
        value={tab}
        onChange={setTab}
        fill
        items={[
          { id: 'tokens', label: 'Tokens' },
          { id: 'nfts', label: 'NFTs' },
          { id: 'activity', label: 'Activity' },
        ]}
        renderPanel={(id) =>
          id === 'tokens' ? (
            <TokensTab address={account.address} native={balance} />
          ) : id === 'nfts' ? (
            <NftsTab address={account.address} />
          ) : (
            <ActivityTab address={account.address} />
          )
        }
      />
    </div>
  );
}

function QuickLink({
  to,
  label,
  icon,
  primary,
}: {
  to: '/send' | '/receive' | '/swap' | '/stake' | '/names' | '/sites';
  label: string;
  icon: ReactNode;
  primary?: boolean;
}) {
  return (
    <Link to={to} className={primary ? 'wl-quick__item wl-quick__item--primary' : 'wl-quick__item'}>
      <span className="wl-quick__icon" aria-hidden>
        {icon}
      </span>
      <span>{label}</span>
    </Link>
  );
}

// ------------------------------------------------------------------------------------ tokens

function TokensTab({ address, native }: { address: string; native: string | null }) {
  const { api } = useDegen();
  const { portfolio, isLoading, isError } = usePortfolio(address);
  const [showHidden, setShowHidden] = useState(false);
  const positions = useMemo(
    () => (portfolio?.positions ?? []).filter((p) => BigInt(p.balance || '0') > 0n),
    [portfolio],
  );
  const infos = useQueries({
    queries: positions.map((p) => ({
      queryKey: degenKeys.token(p.ta),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.token(p.ta, signal),
      staleTime: 60_000,
    })),
  });
  const byTa = new Map<string, TokenWithStats>();
  infos.forEach((q, i) => {
    const p = positions[i];
    if (p && q.data) byTa.set(p.ta, q.data);
  });
  const visible = positions.filter((p) => !byTa.get(p.ta)?.hidden);
  const hidden = positions.filter((p) => byTa.get(p.ta)?.hidden);

  return (
    <div className="wl-stack" data-testid="tokens-tab">
      <ul className="wl-list">
        <li className="wl-row">
          <TokenLabel
            token={{
              ta: null,
              denom: DENOM.base,
              symbol: DENOM.display,
              name: DENOM.display,
              image: null,
              origin: 'native',
              hidden: false,
              verified: true,
            }}
            showTa={false}
            showName={false}
            badges={false}
          />
          <Num value={native ?? '0'} decimals={DENOM.exponent} />
        </li>
        {visible.map((p) => (
          <PositionRow key={p.ta} position={p} token={byTa.get(p.ta) ?? null} />
        ))}
      </ul>
      {isLoading && <SkeletonText lines={2} />}
      {isError && <ChainBalances address={address} />}
      {!isLoading && !isError && positions.length === 0 && (
        <EmptyState compact seed={address} hint="Tokens you buy or receive show up here." />
      )}
      {hidden.length > 0 && (
        <div className="wl-stack wl-stack--tight">
          <Button
            variant="ghost"
            size="sm"
            icon={
              showHidden ? (
                <ChevronDown size={14} strokeWidth={1.5} />
              ) : (
                <ChevronRight size={14} strokeWidth={1.5} />
              )
            }
            onClick={() => setShowHidden((v) => !v)}
            aria-expanded={showHidden}
          >
            Hidden ({hidden.length})
          </Button>
          {showHidden && (
            <ul className="wl-list wl-list--dim">
              {hidden.map((p) => (
                <PositionRow key={p.ta} position={p} token={byTa.get(p.ta) ?? null} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function PositionRow({ position: p, token }: { position: Position; token: TokenWithStats | null }) {
  const pnl = sumDec(p.realizedPnlQuote, p.unrealizedPnlQuote);
  return (
    <li className="wl-row" data-testid="position-row">
      <TokenLabel
        token={{
          ta: p.ta,
          denom: token?.denom ?? '',
          symbol: p.symbol,
          name: token?.name ?? p.symbol,
          image: p.image,
          origin: token?.origin ?? 'standard',
          hidden: token?.hidden ?? false,
          verified: token?.verified ?? false,
          status: token?.status,
        }}
        showName={false}
        badges
      />
      <div className="wl-row__end">
        <Num value={p.balance} decimals={p.decimals} symbol={cleanText(p.symbol)} />
        <span className="wl-row__sub">
          PnL <DecValue value={pnl} />
        </span>
      </div>
    </li>
  );
}

/** a + b on Dec strings without floats (both have at most 18 fraction digits). */
function sumDec(a: string, b: string): string {
  const scale = 18;
  const toInt = (d: string) => {
    const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(d.trim());
    if (!m) return 0n;
    const v = BigInt((m[2] ?? '0') + (m[3] ?? '').padEnd(scale, '0').slice(0, scale));
    return m[1] ? -v : v;
  };
  const s = toInt(a) + toInt(b);
  const neg = s < 0n;
  const abs = (neg ? -s : s).toString().padStart(scale + 1, '0');
  return `${neg ? '-' : ''}${abs.slice(0, -scale)}.${abs.slice(-scale)}`;
}

/** Fallback when the indexer is down: raw bank balances from the chain, no PnL. */
function ChainBalances({ address }: { address: string }) {
  const { balances, isLoading, isError, refetch } = useBalances(address);
  const tokens = balances.filter((c) => c.denom !== DENOM.base);
  if (isLoading) return <SkeletonText lines={2} />;
  if (isError)
    return (
      <ErrorState
        compact
        message="Balances are unavailable right now."
        onRetry={() => void refetch()}
      />
    );
  return (
    <div className="wl-stack wl-stack--tight">
      <p className="wl-muted">Indexer offline: balances straight from the chain, without PnL.</p>
      <ul className="wl-list">
        {tokens.map((c) => (
          <ChainBalanceRow key={c.denom} denom={c.denom} amount={c.amount} />
        ))}
      </ul>
    </div>
  );
}

function ChainBalanceRow({ denom, amount }: { denom: string; amount: string }) {
  const meta = useDenomMeta(denom);
  return (
    <li className="wl-row">
      <span className="wl-row__token">
        <TokenAvatar seed={meta?.ta ?? denom} size={32} alt="" />
        <span className="dg-mono">{meta?.symbol ?? shortDenom(denom)}</span>
      </span>
      <DenomAmount denom={denom} amount={amount} />
    </li>
  );
}

// ------------------------------------------------------------------------------------ NFTs

function NftsTab({ address }: { address: string }) {
  const { api } = useDegen();
  const query = useInfiniteQuery({
    queryKey: ['wallet', 'nfts', address],
    queryFn: ({ pageParam, signal }) => api.walletNfts(address, { cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const items = useMemo(() => (query.data?.pages ?? []).flatMap((p) => p.items), [query.data]);
  const groups = useMemo(() => {
    const m = new Map<string, NftItem[]>();
    for (const it of items) m.set(it.collection, [...(m.get(it.collection) ?? []), it]);
    return [...m.entries()];
  }, [items]);
  if (query.isLoading) return <SkeletonText lines={3} />;
  if (query.isError)
    return (
      <ErrorState
        compact
        message="NFTs are unavailable right now."
        onRetry={() => void query.refetch()}
      />
    );
  if (groups.length === 0)
    return <EmptyState compact seed={`${address}:nft`} hint="NFTs you mint or buy show up here." />;
  return (
    <div className="wl-stack" data-testid="nfts-tab">
      {groups.map(([collection, list]) => (
        <NftGroup key={collection} collection={collection} items={list} />
      ))}
      {query.hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          Load more
        </Button>
      )}
    </div>
  );
}

function NftGroup({ collection, items }: { collection: string; items: NftItem[] }) {
  const view = useView();
  const links = createLinks(view.network.env);
  const { collection: info } = useNftCollection(collection);
  return (
    <section className="wl-stack wl-stack--tight">
      <h3 className="wl-subhead">
        {cleanText(info?.name ?? '') || shortDenom(collection)}{' '}
        <span className="wl-muted dg-mono">{items.length}</span>
      </h3>
      <ul className="wl-nfts">
        {items.map((it) => {
          const src = safeHttpUrl(it.image);
          return (
            <li key={`${it.collection}:${it.id}`}>
              <a
                className="wl-nft"
                href={links.nft.item(it.collection, it.id)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {src ? (
                  <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
                ) : (
                  <TokenAvatar seed={`${it.collection}:${it.id}`} size={96} />
                )}
                <span className="wl-nft__name">{cleanText(it.name) || `#${it.id}`}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------------------------------ activity

const KIND_LABEL: Record<Activity['kind'], string> = {
  send: 'Sent',
  receive: 'Received',
  swap: 'Swap',
  curve_buy: 'Curve buy',
  curve_sell: 'Curve sell',
  create_token: 'Deployed coin',
  graduated: 'Graduated',
  add_liquidity: 'Added liquidity',
  remove_liquidity: 'Removed liquidity',
  nft_mint: 'Mint',
  nft_buy: 'NFT buy',
  nft_sell: 'NFT sale',
  nft_list: 'Listing',
  nft_offer: 'Offer',
  name_register: 'Claimed name',
  bridge_in: 'Bridge in',
  bridge_out: 'Bridge out',
  stake: 'Stake',
  unstake: 'Unstake',
  claim: 'Claim',
  other: 'Transaction',
};

function ActivityTab({ address }: { address: string }) {
  const view = useView();
  const links = createLinks(view.network.env);
  const { activity, isLoading, isError, refetch, hasMore, loadMore, isFetchingNextPage } =
    useActivity(address);
  if (isLoading) return <SkeletonText lines={4} />;
  if (isError)
    return (
      <ErrorState
        compact
        message="Activity is unavailable right now."
        onRetry={() => void refetch()}
      />
    );
  if (activity.length === 0)
    return (
      <EmptyState compact seed={`${address}:activity`} hint="Your transactions show up here." />
    );
  return (
    <div className="wl-stack" data-testid="activity-tab">
      <ul className="wl-list">
        {activity.map((a) => (
          <li key={a.id} className="wl-row wl-row--top">
            <div className="wl-row__main">
              <span className="wl-row__title">
                {KIND_LABEL[a.kind] ?? 'Transaction'}
                {!a.success && (
                  <Badge tone="down" className="wl-ml">
                    FAILED
                  </Badge>
                )}
              </span>
              <span className="wl-row__sub">{cleanText(a.summary)}</span>
              <a
                className="wl-link dg-mono wl-row__sub"
                href={links.scan.tx(a.txHash)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {shortHash(a.txHash)} · <TimeAgo ts={a.ts} suffix=" ago" />
              </a>
            </div>
            <div className="wl-row__end">
              {a.amounts.map((x, i) => (
                <DenomAmount
                  key={`${x.denom}-${i}`}
                  denom={x.denom}
                  amount={x.dir === 'out' ? `-${x.amount}` : x.amount}
                  signed
                  tone={x.dir === 'out' ? 'down' : 'up'}
                />
              ))}
            </div>
          </li>
        ))}
      </ul>
      {hasMore && (
        <Button
          variant="ghost"
          size="sm"
          loading={isFetchingNextPage}
          onClick={() => void loadMore()}
        >
          Load more
        </Button>
      )}
    </div>
  );
}
