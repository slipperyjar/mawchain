/**
 * Network pages (P09 §1): home with live status and feeds, block list, block, tx (decoded from its
 * raw bytes), and the free-text search results.
 */
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BRAND, DENOM } from '@degen/config';
import { useChannel, useNetworkStatus } from '@degen/react';
import { ApiError, cleanText, humanize, lookupType, parseMemo, txRisk } from '@degen/sdk';
import type { BlockSummary, Page, SearchResult, TxSummary } from '@degen/types';
import {
  Amount,
  Badge,
  EmptyState,
  Eyebrow,
  GlassBackdrop,
  LiveDot,
  MawRipple,
  MonoValue,
  NotchedCard,
  TimeAgo,
  formatCount,
  formatHeight,
  formatPct,
  useIsMobile,
  type Column,
} from '@degen/ui';
import { SearchBox } from '../components/SearchBox';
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
import { DecodedMessages, EventsList, RawJson, type TxEventView } from '../components/messages';
import {
  useBlock,
  useBlockList,
  useBlocksFeed,
  useDecodedTx,
  useSearch,
  useTx,
  useTxsFeed,
} from '../lib/queries';
import { detectQuery, pathFor, resultPath } from '../lib/search';

// ---------------------------------------------------------------- shared columns

const ok = (t: TxSummary) => t.code === 0;

export function TxStatus({ tx }: { tx: Pick<TxSummary, 'code' | 'codespace'> }) {
  return tx.code === 0 ? (
    <Badge tone="up">SUCCESS</Badge>
  ) : (
    <Badge tone="down" title={`${tx.codespace ?? 'sdk'} ${tx.code}`}>
      FAILED
    </Badge>
  );
}

const firstMsg = (t: TxSummary) => {
  const m = t.msgs[0];
  if (!m) return 'No messages';
  const more = t.msgs.length > 1 ? ` (+${t.msgs.length - 1})` : '';
  return `${cleanText(m.summary, 120)}${more}`;
};

export const TX_COLUMNS: Array<Column<TxSummary>> = [
  {
    id: 'hash',
    header: 'Tx',
    width: 'minmax(150px, 1fr)',
    cell: (t) => <Hash value={t.hash} to={`/tx/${t.hash}`} short />,
  },
  { id: 'what', header: 'What', width: 'minmax(220px, 3fr)', cell: (t) => firstMsg(t) },
  {
    id: 'signer',
    header: 'Signer',
    width: 'minmax(150px, 1fr)',
    hideOnMobile: true,
    cell: (t) => <Addr address={t.signer} />,
  },
  {
    id: 'block',
    header: 'Block',
    width: '90px',
    align: 'right',
    hideOnMobile: true,
    cell: (t) => <InLink to={`/block/${t.height}`}>{t.height}</InLink>,
  },
  { id: 'status', header: 'Status', width: '96px', cell: (t) => <TxStatus tx={t} /> },
  { id: 'age', header: 'Age', width: '64px', align: 'right', cell: (t) => <TimeAgo ts={t.time} /> },
];

export function txCard(t: TxSummary) {
  return (
    <>
      <div className="flex items-center justify-between gap-2 pb-1">
        <Hash value={t.hash} to={`/tx/${t.hash}`} />
        <TxStatus tx={t} />
      </div>
      <p className="pb-1 text-bone">{firstMsg(t)}</p>
      <CardLine label="Signer">
        <Addr address={t.signer} />
      </CardLine>
      <CardLine label="Block">
        <InLink to={`/block/${t.height}`}>{t.height}</InLink> ·{' '}
        <TimeAgo ts={t.time} suffix=" ago" />
      </CardLine>
    </>
  );
}

const BLOCK_COLUMNS: Array<Column<BlockSummary>> = [
  {
    id: 'height',
    header: 'Block',
    width: '110px',
    cell: (b) => <InLink to={`/block/${b.height}`}>{b.height}</InLink>,
  },
  {
    id: 'proposer',
    header: 'Proposer',
    width: 'minmax(160px, 2fr)',
    cell: (b) => cleanText(b.proposerMoniker ?? '', 40) || <MonoValue>{b.proposer}</MonoValue>,
  },
  {
    id: 'txs',
    header: 'Txs',
    width: '64px',
    align: 'right',
    cell: (b) => <MonoValue>{b.txCount}</MonoValue>,
  },
  {
    id: 'gas',
    header: 'Gas',
    width: '110px',
    align: 'right',
    hideOnMobile: true,
    cell: (b) => <MonoValue>{formatCount(b.gasUsed)}</MonoValue>,
  },
  { id: 'age', header: 'Age', width: '64px', align: 'right', cell: (b) => <TimeAgo ts={b.time} /> },
];

function blockCard(b: BlockSummary) {
  return (
    <>
      <div className="flex items-center justify-between">
        <InLink to={`/block/${b.height}`}>Block {b.height}</InLink>
        <TimeAgo ts={b.time} suffix=" ago" />
      </div>
      <CardLine label="Proposer">
        {cleanText(b.proposerMoniker ?? '', 40) || shortProposer(b.proposer)}
      </CardLine>
      <CardLine label="Txs">
        <MonoValue>{b.txCount}</MonoValue>
      </CardLine>
    </>
  );
}

const shortProposer = (p: string) => (p.length > 16 ? `${p.slice(0, 8)}…${p.slice(-6)}` : p);

// ---------------------------------------------------------------- home

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="scan-stat">
      <span className="scan-stat__label">{label}</span>
      <span className="scan-stat__value">{value}</span>
    </div>
  );
}

export function HomePage() {
  const qc = useQueryClient();
  const { status, socket } = useNetworkStatus();
  const blocks = useBlocksFeed();
  const txs = useTxsFeed();
  useChannel('blocks', (b) => {
    qc.setQueryData<Page<BlockSummary>>(['scan', 'blocks', 'latest'], (prev) =>
      prev && !prev.items.some((x) => x.height === b.height)
        ? { ...prev, items: [b, ...prev.items].slice(0, 12) }
        : prev,
    );
    if (b.txCount > 0) void qc.invalidateQueries({ queryKey: ['scan', 'txs', 'latest'] });
  });
  const live = socket === 'open' ? 'live' : status ? 'reconnecting' : 'offline';
  // no keyboard popping up over the page on phones
  const mobile = useIsMobile();
  return (
    <>
      <section className="scan-hero" aria-labelledby="scan-title">
        <GlassBackdrop variant="hero" />
        <div className="scan-hero__inner">
          <div className="scan-hero__copy">
            <Eyebrow>
              <span className="inline-flex items-center gap-2">
                <LiveDot status={live} size="sm" />
                Explorer{status ? ` · ${status.chainId}` : ''}
              </span>
            </Eyebrow>
            <h1 id="scan-title" className="scan-hero__title">
              {BRAND.short} <span>Scan</span>
            </h1>
            <p className="scan-hero__lede">
              Every block, transaction, address and token on {BRAND.name}, decoded into plain words.
            </p>
            <SearchBox autoFocus={!mobile} />
            <p className="scan-hints">
              {status && (
                <InLink to={`/block/${status.height}`}>
                  Latest block {formatHeight(status.height)}
                </InLink>
              )}
              <InLink to="/validators">Validators</InLink>
              <InLink to="/proposals">Governance</InLink>
            </p>
          </div>
          <div className="scan-hero__emblem" aria-hidden>
            <MawRipple rings={12} start={12} step={20} width={2} from={0.85} to={0.1} box={340} />
          </div>
        </div>
      </section>
      <div className="scan-wrap">
        <section aria-label="Network status" className="scan-stats">
          <Stat
            label="Height"
            value={<MonoValue roll>{status ? formatHeight(status.height) : '—'}</MonoValue>}
          />
          <Stat
            label="Block time"
            value={
              <MonoValue>{status ? `${(status.blockTimeMs / 1000).toFixed(2)}s` : '—'}</MonoValue>
            }
          />
          <Stat
            label="TPS 1m"
            value={<MonoValue>{status ? status.tps1m.toFixed(2) : '—'}</MonoValue>}
          />
          <Stat
            label="Validators"
            value={<MonoValue>{status ? status.validators : '—'}</MonoValue>}
          />
          <Stat
            label="Bonded"
            value={<MonoValue>{status ? formatPct(status.bondedPct) : '—'}</MonoValue>}
          />
        </section>
        <div className="grid grid-cols-1 gap-gap lg:grid-cols-2">
          <Section title="Latest blocks" actions={<InLink to="/blocks">All blocks</InLink>} flush>
            <Rows
              label="Latest blocks"
              rows={blocks.data?.items}
              rowKey={(b) => String(b.height)}
              columns={BLOCK_COLUMNS}
              card={blockCard}
              loading={blocks.isLoading}
              error={blocks.error}
              onRetry={() => void blocks.refetch()}
              height={520}
            />
          </Section>
          <Section title="Latest transactions" flush>
            <Rows
              label="Latest transactions"
              rows={txs.data?.items}
              rowKey={(t) => t.hash}
              columns={TX_COLUMNS.filter((c) => c.id !== 'signer')}
              card={txCard}
              loading={txs.isLoading}
              error={txs.error}
              onRetry={() => void txs.refetch()}
              empty="No transactions yet."
              height={520}
            />
          </Section>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- blocks

export function BlocksPage() {
  const list = useBlockList();
  return (
    <>
      <PageHead mark="Blocks" title="Blocks" />
      <Section flush>
        <Rows
          label="Blocks"
          rows={list.items}
          rowKey={(b) => String(b.height)}
          columns={BLOCK_COLUMNS}
          card={blockCard}
          loading={list.isLoading}
          error={list.error}
          onRetry={() => void list.refetch()}
          onEndReached={() =>
            list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()
          }
        />
      </Section>
    </>
  );
}

export function BlockPage({ height }: { height: number }) {
  const b = useBlock(height);
  if (!Number.isSafeInteger(height) || height <= 0) return <NotFound what="block" />;
  if (b.isLoading) return <Loading lines={6} />;
  if (b.error)
    return b.error instanceof ApiError && b.error.status === 404 ? (
      <NotFound what={`block ${height}`} hint="It may not be produced yet." />
    ) : (
      <LoadError error={b.error} onRetry={() => void b.refetch()} />
    );
  const block = b.data;
  if (!block) return <NotFound what={`block ${height}`} />;
  return (
    <>
      <PageHead
        mark="Block"
        title={`Block ${block.height}`}
        actions={
          <>
            {block.height > 1 && <InLink to={`/block/${block.height - 1}`}>Previous</InLink>}
            <InLink to={`/block/${block.height + 1}`}>Next</InLink>
          </>
        }
      />
      <Section title="Header">
        <KV
          items={[
            { label: 'Height', value: <MonoValue>{block.height}</MonoValue> },
            {
              label: 'Time',
              value: (
                <>
                  <TimeAgo ts={block.time} suffix=" ago" /> ·{' '}
                  <MonoValue>{new Date(block.time).toISOString()}</MonoValue>
                </>
              ),
            },
            { label: 'Hash', value: <Hash value={block.hash} full /> },
            {
              label: 'Proposer',
              value: (
                <span>
                  {cleanText(block.proposerMoniker ?? '', 60) || 'Unknown moniker'}{' '}
                  <MonoValue tone="faint">{block.proposer}</MonoValue>
                </span>
              ),
            },
            { label: 'Transactions', value: <MonoValue>{block.txCount}</MonoValue> },
            { label: 'Gas used', value: <MonoValue>{formatCount(block.gasUsed)}</MonoValue> },
          ]}
        />
      </Section>
      <Section title={`Transactions (${block.txs.length})`} flush>
        <Rows
          label="Block transactions"
          rows={block.txs}
          rowKey={(t) => t.hash}
          columns={TX_COLUMNS.filter((c) => c.id !== 'block')}
          card={txCard}
          empty="An empty block."
          height={Math.min(560, 56 + block.txs.length * 48)}
        />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- tx

export function TxPage({ hash }: { hash: string }) {
  const h = hash.toUpperCase();
  const valid = /^[0-9A-F]{64}$/.test(h);
  const tx = useTx(valid ? h : '');
  const decoded = useDecodedTx(tx.data);
  if (!valid) return <NotFound what="transaction" hint="A tx hash is 64 hex characters." />;
  if (tx.isLoading) return <Loading lines={8} />;
  if (tx.error) return <LoadError error={tx.error} onRetry={() => void tx.refetch()} />;
  if (!tx.data)
    return (
      <>
        <PageHead mark="Transaction" title={<Hash value={h} full />} />
        <NotFound
          what="indexed transaction yet"
          hint="Fresh txs show up within a few seconds. This page refreshes on its own."
        />
      </>
    );
  const t = tx.data;
  const memo = parseMemo(t.memo);
  const err = humanize(t.codespace ?? '', t.code, t.rawLog);
  const msgs = decoded.data?.msgs ?? null;
  return (
    <>
      <PageHead
        mark="Transaction"
        title={<Hash value={t.hash} full />}
        sub={msgs && msgs.length > 0 ? msgs.map((m) => m.summary).join(' · ') : firstMsg(t)}
        actions={<TxStatus tx={t} />}
      />
      {!ok(t) && (
        <NotchedCard strong className="mb-gap">
          <p className="text-16 font-semibold text-down">{err.title}</p>
          {err.hint && <p className="pt-1 text-14 text-bone-dim">{err.hint}</p>}
          <p className="pt-1 dg-mono text-12 text-bone-faint">
            {t.codespace ?? 'sdk'} · code {t.code}
          </p>
        </NotchedCard>
      )}
      <Section title="Overview">
        <KV
          items={[
            { label: 'Status', value: ok(t) ? 'Success' : `Failed: ${err.title}` },
            {
              label: 'Block',
              value: (
                <>
                  <InLink to={`/block/${t.height}`}>{t.height}</InLink> ·{' '}
                  <TimeAgo ts={t.time} suffix=" ago" />
                </>
              ),
            },
            { label: 'Signer', value: <Addr address={t.signer} /> },
            { label: 'Fee', value: <Amount value={t.fee} decimals={DENOM.exponent} coin /> },
            {
              label: 'Gas',
              value: (
                <MonoValue>
                  {formatCount(t.gasUsed)} used of {formatCount(t.gasWanted)}
                </MonoValue>
              ),
            },
            {
              label: 'Memo',
              value: (
                <span className="flex flex-wrap items-center gap-2">
                  {memo.app && <Badge tone="chem">APP {memo.app.toUpperCase()}</Badge>}
                  {Object.entries(memo.extras).map(([k, v]) => (
                    <Badge key={k} tone="khaki">
                      {`${k}=${v}`}
                    </Badge>
                  ))}
                  <span className="break-all">{memo.user || (memo.app ? '' : 'None')}</span>
                </span>
              ),
            },
            msgs && txRisk(msgs) !== 'normal'
              ? { label: 'Note', value: 'Some messages carry a risk note: read them below.' }
              : null,
          ]}
        />
      </Section>
      <Section title={`Messages (${t.msgs.length})`}>
        {decoded.isLoading && <Loading lines={4} />}
        {decoded.error && (
          <LoadError error={decoded.error} onRetry={() => void decoded.refetch()} />
        )}
        {msgs && <DecodedMessages msgs={msgs} />}
        {decoded.data === null && (
          <EmptyState
            phrase="The node no longer serves this block."
            hint="Summaries from the indexer are shown instead."
            compact
          />
        )}
        {decoded.data === null && (
          <ul className="flex flex-col gap-1 pt-2 text-14">
            {t.msgs.map((m, i) => (
              <li key={i}>{cleanText(m.summary, 300)}</li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Events">
        <EventsList events={t.events as TxEventView[]} />
      </Section>
      <Section title="Raw">
        <RawJson
          value={{
            ...t,
            body: decoded.data
              ? {
                  memo: decoded.data.view.memo,
                  fee: decoded.data.view.fee,
                  timeoutHeight: decoded.data.view.timeoutHeight,
                  messages: decoded.data.view.messages.map((m) => {
                    const type = lookupType(m.typeUrl);
                    let value: unknown;
                    try {
                      value =
                        type && m.value instanceof Uint8Array
                          ? type.toJSON(type.decode(m.value))
                          : null;
                    } catch {
                      value = null;
                    }
                    return { '@type': m.typeUrl, ...(value as object | null) };
                  }),
                }
              : null,
          }}
        />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- search

const KIND_LABEL: Record<SearchResult['kind'], string> = {
  token: 'Token',
  address: 'Address',
  tx: 'Tx',
  block: 'Block',
  name: 'Name',
  collection: 'Collection',
  pool: 'Pool',
};

export function SearchPage({ q }: { q: string }) {
  const target = detectQuery(q);
  const direct = target ? pathFor(target) : null;
  const res = useSearch(q);
  return (
    <>
      <PageHead mark="Search" title="Search" />
      <div className="pb-gap">
        <SearchBox initial={q} key={q} compact />
      </div>
      {direct && target && (
        <p className="pb-gap text-14">
          Looks like a {target.kind === 'ta' ? 'token or collection address' : target.kind}:{' '}
          <InLink to={direct}>open it</InLink>
        </p>
      )}
      {!q.trim() ? (
        <EmptyState phrase="Type something to search." compact />
      ) : res.isLoading ? (
        <Loading />
      ) : res.error ? (
        <LoadError error={res.error} onRetry={() => void res.refetch()} />
      ) : (res.data ?? []).length === 0 ? (
        <EmptyState phrase="Nothing matches." hint="Try a full hash, address or token symbol." />
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Search results">
          {(res.data ?? []).map((r) => (
            <li key={`${r.kind}:${r.id}`} className="scan-card p-3">
              <a href={resultPath(r)} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-16 text-bone">{cleanText(r.label, 80)}</span>
                  {r.sub && (
                    <span className="block text-13 text-bone-dim">{cleanText(r.sub, 120)}</span>
                  )}
                </span>
                <Badge tone="olive">{KIND_LABEL[r.kind] ?? r.kind}</Badge>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
