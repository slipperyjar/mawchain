/**
 * Asset pages (P09 §1): token (registry metadata, supply, creator, curve or pool status, holders,
 * trades, Open in), pool (reserves, LP supply, fee, source, trades), collection (basic data and a
 * link to Market) and name (record, owner, expiry, records). All metadata is untrusted text.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { DENOM } from '@degen/config';
import { useDegen, useToken } from '@degen/react';
import {
  ApiError,
  cleanText,
  formatName,
  isTA,
  links,
  normalizeName,
  poolIdFromLpDenom,
  taFromDenom,
} from '@degen/sdk';
import type { Holder, Pool, Trade } from '@degen/types';
import {
  Amount,
  Badge,
  Button,
  MonoValue,
  OpenIn,
  ProgressBar,
  Tabs,
  TimeAgo,
  TokenLabel,
  cleanMultiline,
  formatAbsoluteTime,
  formatBps,
  formatCount,
  formatPct,
  safeHttpUrl,
  type Column,
} from '@degen/ui';
import {
  Addr,
  CardLine,
  Hash,
  InLink,
  KV,
  LoadError,
  Loading,
  NotFound,
  PageHead,
  Rows,
  Section,
} from '../components/kit';
import {
  useCollectionOf,
  useNameRecord,
  usePoolOf,
  useTokenHolders,
  useTokenTrades,
} from '../lib/queries';

const is404 = (e: unknown) => e instanceof ApiError && e.status === 404;

function SafeLink({ href, children }: { href: string | null | undefined; children: ReactNode }) {
  const url = safeHttpUrl(href ?? null);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="text-chem break-all"
    >
      {children}
    </a>
  );
}

/** A record value: a link when it is a safe http(s) URL, plain cleaned text otherwise. */
function linkOrText(value: string): ReactNode {
  const text = cleanText(value, 80);
  return safeHttpUrl(value) ? (
    <SafeLink href={value}>{text}</SafeLink>
  ) : (
    <span className="break-all">{text}</span>
  );
}

// ---------------------------------------------------------------- token

function tradeColumns(decimals: number, symbol: string): Array<Column<Trade>> {
  return [
    {
      id: 'side',
      header: 'Side',
      width: '72px',
      cell: (t) => <Badge tone={t.side === 'buy' ? 'up' : 'down'}>{t.side.toUpperCase()}</Badge>,
    },
    {
      id: 'tokens',
      header: symbol,
      width: 'minmax(120px, 1fr)',
      align: 'right',
      cell: (t) => <Amount value={t.tokenAmount} decimals={decimals} symbol={null} />,
    },
    {
      id: 'quote',
      header: DENOM.display,
      width: 'minmax(120px, 1fr)',
      align: 'right',
      cell: (t) => <Amount value={t.quoteAmount} decimals={DENOM.exponent} symbol={null} />,
    },
    {
      id: 'trader',
      header: 'Trader',
      width: 'minmax(150px, 1fr)',
      hideOnMobile: true,
      cell: (t) => <Addr address={t.trader} name={t.traderName} />,
    },
    {
      id: 'venue',
      header: 'Venue',
      width: '90px',
      hideOnMobile: true,
      cell: (t) => (t.venue === 'curve' ? 'Curve' : `Pool #${t.poolId ?? '?'}`),
    },
    {
      id: 'tx',
      header: 'Tx',
      width: 'minmax(130px, 1fr)',
      hideOnMobile: true,
      cell: (t) => <Hash value={t.txHash} to={`/tx/${t.txHash}`} />,
    },
    { id: 'age', header: 'Age', width: '64px', align: 'right', cell: (t) => <TimeAgo ts={t.ts} /> },
  ];
}

function tradeCard(decimals: number, symbol: string) {
  return function TradeCard(t: Trade) {
    return (
      <>
        <div className="flex items-center justify-between pb-1">
          <Badge tone={t.side === 'buy' ? 'up' : 'down'}>{t.side.toUpperCase()}</Badge>
          <TimeAgo ts={t.ts} suffix=" ago" />
        </div>
        <CardLine label={symbol}>
          <Amount value={t.tokenAmount} decimals={decimals} symbol={null} />
        </CardLine>
        <CardLine label={DENOM.display}>
          <Amount value={t.quoteAmount} decimals={DENOM.exponent} symbol={null} />
        </CardLine>
        <CardLine label="Trader">
          <Addr address={t.trader} name={t.traderName} />
        </CardLine>
        <CardLine label="Tx">
          <Hash value={t.txHash} to={`/tx/${t.txHash}`} />
        </CardLine>
      </>
    );
  };
}

function holderColumns(decimals: number): Array<Column<Holder>> {
  return [
    {
      id: 'rank',
      header: '#',
      width: '48px',
      cell: (_h, i) => <MonoValue tone="faint">{i + 1}</MonoValue>,
    },
    {
      id: 'address',
      header: 'Holder',
      width: 'minmax(180px, 2fr)',
      cell: (h) => (
        <span className="inline-flex flex-wrap items-center gap-1">
          <Addr address={h.address} name={h.name} />
          {h.tags.map((t) => (
            <Badge key={t} tone="khaki">
              {t.toUpperCase()}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      id: 'balance',
      header: 'Balance',
      width: 'minmax(140px, 1fr)',
      align: 'right',
      cell: (h) => <Amount value={h.balance} decimals={decimals} symbol={null} />,
    },
    {
      id: 'pct',
      header: 'Share',
      width: '80px',
      align: 'right',
      cell: (h) => <MonoValue>{formatPct(h.pct, 2)}</MonoValue>,
    },
  ];
}

function holderCard(decimals: number) {
  return function HolderCard(h: Holder) {
    return (
      <>
        <Addr address={h.address} name={h.name} />
        <CardLine label="Balance">
          <Amount value={h.balance} decimals={decimals} symbol={null} />
        </CardLine>
        <CardLine label="Share">
          <MonoValue>{formatPct(h.pct, 2)}</MonoValue>
        </CardLine>
      </>
    );
  };
}

const STATUS_LABEL = {
  curve: 'On curve',
  graduated: 'Graduated',
  amm: 'In a pool',
  none: 'No market',
} as const;

export function TokenPage({ ta }: { ta: string }) {
  const router = useRouter();
  const valid = isTA(ta);
  const tq = useToken(valid ? ta : null);
  const notToken = is404(tq.error);
  const collection = useCollectionOf(valid && notToken ? ta : '');
  const isCollection = notToken && !!collection.data;
  useEffect(() => {
    if (isCollection) router.history.replace(`/collection/${ta}`);
  }, [isCollection, router, ta]);
  const [tab, setTab] = useState<'trades' | 'holders'>('trades');
  const trades = useTokenTrades(valid && !notToken ? ta : '');
  const holders = useTokenHolders(valid && !notToken ? ta : '');

  if (!valid) return <NotFound what="token address" hint="A token address is 32 bytes long." />;
  if (tq.isLoading || (notToken && collection.isLoading)) return <Loading lines={8} />;
  if (notToken) return <NotFound what="token or collection with this address" />;
  if (tq.error) return <LoadError error={tq.error} onRetry={() => void tq.refetch()} />;
  const t = tq.token;
  if (!t) return <NotFound what="token with this address" />;
  const symbol = cleanText(t.symbol, 16) || '?';
  const curve = t.stats.curve;
  return (
    <>
      <PageHead
        mark="TOKEN"
        title={<TokenLabel token={t} size="lg" showName badges />}
        actions={t.hidden ? <Badge kind="HIDDEN" /> : undefined}
      />
      <OpenIn
        ta={t.ta ?? ta}
        origin={t.origin}
        status={t.status}
        current="scan"
        className="mb-gap"
      />
      <Section title="Registry">
        <KV
          items={[
            { label: 'Token address', value: <Hash value={ta} full /> },
            { label: 'Denom', value: <MonoValue className="break-all">{t.denom}</MonoValue> },
            { label: 'Decimals', value: <MonoValue>{t.decimals}</MonoValue> },
            {
              label: 'Total supply',
              value: <Amount value={t.totalSupply} decimals={t.decimals} symbol={symbol} />,
            },
            t.creator
              ? { label: 'Creator', value: <Addr address={t.creator} name={t.creatorName} /> }
              : null,
            {
              label: 'Origin',
              value: (
                <span>
                  {t.origin}
                  {t.originChain && ` · ${cleanText(t.originChain, 40)}`}
                  {t.originAddress && (
                    <>
                      {' '}
                      <MonoValue tone="faint" className="break-all">
                        {cleanText(t.originAddress, 120)}
                      </MonoValue>
                    </>
                  )}
                </span>
              ),
            },
            {
              label: 'Status',
              value: (
                <span className="flex flex-col gap-1">
                  <span>{STATUS_LABEL[t.status]}</span>
                  {curve && !curve.complete && <ProgressBar valueBps={curve.progressBps} />}
                  {curve?.graduatedPoolId !== null && curve?.graduatedPoolId !== undefined && (
                    <InLink to={`/pool/${curve.graduatedPoolId}`}>
                      Pool #{curve.graduatedPoolId}
                    </InLink>
                  )}
                  {!curve && t.stats.topPoolId !== null && (
                    <InLink to={`/pool/${t.stats.topPoolId}`}>Pool #{t.stats.topPoolId}</InLink>
                  )}
                </span>
              ),
            },
            { label: 'Holders', value: <MonoValue>{formatCount(t.stats.holders)}</MonoValue> },
            {
              label: 'Created',
              value: (
                <>
                  <InLink to={`/block/${t.createdHeight}`}>Block {t.createdHeight}</InLink> ·{' '}
                  <TimeAgo ts={t.createdAt} suffix=" ago" />
                </>
              ),
            },
            t.description
              ? {
                  label: 'Description',
                  value: (
                    <span className="whitespace-pre-line">
                      {cleanMultiline(t.description, 600)}
                    </span>
                  ),
                }
              : null,
            Object.keys(t.socials).length > 0
              ? {
                  label: 'Links',
                  value: (
                    <span className="flex flex-wrap gap-3">
                      <SafeLink href={t.socials.website}>Website</SafeLink>
                      <SafeLink href={t.socials.x}>X</SafeLink>
                      <SafeLink href={t.socials.telegram}>Telegram</SafeLink>
                    </span>
                  ),
                }
              : null,
          ]}
        />
      </Section>
      <Tabs
        label="Token views"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'trades', label: 'Trades' },
          { id: 'holders', label: 'Holders', badge: holders.data?.length },
        ]}
      />
      <div className="pt-gap">
        {tab === 'trades' ? (
          <Section flush>
            <Rows
              label="Trades"
              rows={trades.items}
              rowKey={(x) => x.id}
              columns={tradeColumns(t.decimals, symbol)}
              card={tradeCard(t.decimals, symbol)}
              loading={trades.isLoading}
              error={trades.error}
              onRetry={() => void trades.refetch()}
              empty="No trades yet."
              onEndReached={() =>
                trades.hasNextPage && !trades.isFetchingNextPage && void trades.fetchNextPage()
              }
            />
          </Section>
        ) : (
          <Section flush>
            <Rows
              label="Holders"
              rows={holders.data}
              rowKey={(h) => h.address}
              columns={holderColumns(t.decimals)}
              card={holderCard(t.decimals)}
              loading={holders.isLoading}
              error={holders.error}
              onRetry={() => void holders.refetch()}
              empty="No holders."
            />
          </Section>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- pool

interface DenomInfo {
  label: string;
  decimals: number;
  ta: string | null;
}

/** Symbol and decimals of a pool side: DEGEN, a token (from the indexer) or an LP denom. */
function useDenomInfo(denom: string | undefined): DenomInfo | null {
  const { api } = useDegen();
  const ta = denom ? taFromDenom(denom) : null;
  const q = useQuery({
    queryKey: ['scan', 'denom', denom],
    enabled: !!ta,
    queryFn: ({ signal }) => api.token(ta ?? '', signal),
  });
  if (!denom) return null;
  if (denom === DENOM.base) return { label: DENOM.display, decimals: DENOM.exponent, ta: null };
  const lp = poolIdFromLpDenom(denom);
  if (lp !== null) return { label: `LP #${lp}`, decimals: DENOM.exponent, ta: null };
  if (q.data) return { label: cleanText(q.data.symbol, 16) || '?', decimals: q.data.decimals, ta };
  return { label: cleanText(denom, 24), decimals: 0, ta };
}

function Reserve({ amount, info }: { amount: string; info: DenomInfo | null }) {
  if (!info) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <Amount value={amount} decimals={info.decimals} symbol={info.label} />
      {info.ta && <InLink to={`/token/${info.ta}`}>token</InLink>}
    </span>
  );
}

export function PoolPage({ id }: { id: number }) {
  const valid = Number.isSafeInteger(id) && id > 0;
  const pq = usePoolOf(valid ? id : 0);
  const pool: Pool | undefined = pq.data;
  const d0 = useDenomInfo(pool?.denom0);
  const d1 = useDenomInfo(pool?.denom1);
  const tokenTa = d0?.ta ?? d1?.ta ?? null;
  const tokenInfo = d0?.ta ? d0 : d1;
  const trades = useTokenTrades(tokenTa ?? '');
  const poolTrades = trades.items.filter((t) => t.venue === 'amm' && t.poolId === id);

  if (!valid) return <NotFound what="pool" />;
  if (pq.isLoading) return <Loading lines={6} />;
  if (pq.error)
    return is404(pq.error) ? (
      <NotFound what={`pool #${id}`} />
    ) : (
      <LoadError error={pq.error} onRetry={() => void pq.refetch()} />
    );
  const p = pool;
  if (!p) return <NotFound what={`pool #${id}`} />;
  return (
    <>
      <PageHead
        mark="POOL"
        title={`Pool #${p.id}`}
        sub={`${d0?.label ?? ''} / ${d1?.label ?? ''}`}
        actions={
          <a className="text-chem" href={links().swap.pool(p.id)}>
            Open in Swap
          </a>
        }
      />
      <Section title="Pool">
        <KV
          items={[
            { label: 'Reserve 0', value: <Reserve amount={p.reserve0} info={d0} /> },
            { label: 'Reserve 1', value: <Reserve amount={p.reserve1} info={d1} /> },
            {
              label: 'LP supply',
              value: (
                <Amount value={p.totalShares} decimals={DENOM.exponent} symbol={`LP #${p.id}`} />
              ),
            },
            { label: 'Fee', value: <MonoValue>{formatBps(p.feeBps, 2)}</MonoValue> },
            {
              label: 'Source',
              value: p.source === 'graduation' ? 'Curve graduation' : 'Created by a user',
            },
            { label: 'Creator', value: <Addr address={p.creator} /> },
            { label: 'Created', value: <TimeAgo ts={p.createdAt} suffix=" ago" /> },
          ]}
        />
      </Section>
      {tokenTa && tokenInfo && (
        <Section title="Trades" flush>
          <Rows
            label="Pool trades"
            rows={poolTrades}
            rowKey={(x) => x.id}
            columns={tradeColumns(tokenInfo.decimals, tokenInfo.label).filter(
              (c) => c.id !== 'venue',
            )}
            card={tradeCard(tokenInfo.decimals, tokenInfo.label)}
            loading={trades.isLoading}
            error={trades.error}
            onRetry={() => void trades.refetch()}
            empty="No pool trades in the latest page."
          />
          {trades.hasNextPage && (
            <div className="p-card">
              <Button
                size="sm"
                variant="ghost"
                loading={trades.isFetchingNextPage}
                onClick={() => void trades.fetchNextPage()}
              >
                Load more
              </Button>
            </div>
          )}
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- collection

export function CollectionPage({ address }: { address: string }) {
  const valid = isTA(address);
  const c = useCollectionOf(valid ? address : '');
  if (!valid) return <NotFound what="collection address" />;
  if (c.isLoading) return <Loading lines={6} />;
  if (c.error)
    return is404(c.error) ? (
      <NotFound what="collection with this address" />
    ) : (
      <LoadError error={c.error} onRetry={() => void c.refetch()} />
    );
  const col = c.data;
  if (!col) return <NotFound what="collection with this address" />;
  return (
    <>
      <PageHead
        mark="COLLECTION"
        title={cleanText(col.name, 60) || 'Untitled collection'}
        sub={cleanText(col.symbol, 16)}
        actions={
          <a className="text-chem" href={links().nft.collection(address)}>
            Open in Market
          </a>
        }
      />
      <Section title="Collection">
        <KV
          items={[
            { label: 'Address', value: <Hash value={address} full /> },
            { label: 'Creator', value: <Addr address={col.creator} name={col.creatorName} /> },
            {
              label: 'Minted',
              value: (
                <MonoValue>{`${formatCount(col.minted)} of ${col.maxSupply ? formatCount(col.maxSupply) : 'unlimited'}`}</MonoValue>
              ),
            },
            { label: 'Owners', value: <MonoValue>{formatCount(col.stats.owners)}</MonoValue> },
            {
              label: 'Floor',
              value: col.stats.floor ? (
                <Amount value={col.stats.floor} decimals={DENOM.exponent} coin />
              ) : (
                'No listings'
              ),
            },
            {
              label: 'Volume, all time',
              value: <Amount value={col.stats.volumeAll} decimals={DENOM.exponent} coin />,
            },
            { label: 'Royalty', value: <MonoValue>{formatBps(col.royaltyBps, 2)}</MonoValue> },
            { label: 'Transferable', value: col.transferable ? 'Yes' : 'No (soulbound)' },
            { label: 'Revealed', value: col.revealed ? 'Yes' : 'Not yet' },
            col.description
              ? {
                  label: 'Description',
                  value: (
                    <span className="whitespace-pre-line">
                      {cleanMultiline(col.description, 600)}
                    </span>
                  ),
                }
              : null,
          ]}
        />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- name

export function NamePage({ name: raw }: { name: string }) {
  const name = normalizeName(raw);
  const q = useNameRecord(name ?? '');
  if (!name)
    return (
      <NotFound what="valid name" hint="Names are 3 to 20 characters: a–z, 0–9 and hyphens." />
    );
  if (q.isLoading) return <Loading lines={5} />;
  if (q.error && !is404(q.error))
    return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  const r = q.data;
  if (!r)
    return (
      <>
        <PageHead mark="NAME" title={formatName(name)} />
        <NotFound
          what="owner for this name"
          hint={
            <>
              It is free to claim in{' '}
              <a className="text-chem" href={links().names(name)}>
                Names
              </a>
              .
            </>
          }
        />
      </>
    );
  const rec = r.records;
  return (
    <>
      <PageHead
        mark="NAME"
        title={formatName(cleanText(r.name, 24))}
        actions={
          <a className="text-chem" href={links().names(r.name)}>
            Open in Names
          </a>
        }
      />
      <Section title="Record">
        <KV
          items={[
            { label: 'Owner', value: <Addr address={r.owner} /> },
            {
              label: 'Expires',
              value: (
                <span className="inline-flex items-center gap-2">
                  <MonoValue>{formatAbsoluteTime(r.expiresAt)}</MonoValue>
                  {r.inGrace && <Badge tone="wait">GRACE</Badge>}
                </span>
              ),
            },
            {
              label: 'Primary for',
              value: r.primaryFor ? <Addr address={r.primaryFor} /> : 'Not set',
            },
            rec.avatar ? { label: 'Avatar', value: linkOrText(rec.avatar) } : null,
            rec.x ? { label: 'X', value: cleanText(rec.x, 40) } : null,
            rec.telegram ? { label: 'Telegram', value: cleanText(rec.telegram, 40) } : null,
            rec.website ? { label: 'Website', value: linkOrText(rec.website) } : null,
            rec.text
              ? {
                  label: 'Text',
                  value: (
                    <span className="whitespace-pre-line">{cleanMultiline(rec.text, 400)}</span>
                  ),
                }
              : null,
          ]}
        />
      </Section>
    </>
  );
}
