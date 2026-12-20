/**
 * Address page (P09 §1): DEGEN balance, tokens, NFTs, names, activity with a type filter and a CSV
 * export (built in the browser, up to 10,000 rows), "Funded by" from the indexer, and the validator
 * block when the address operates one.
 */
import { useMemo, useState } from 'react';
import { BECH32, DENOM } from '@degen/config';
import { useDegen } from '@degen/react';
import {
  addressBytes,
  cleanText,
  formatName,
  isAddress,
  toBech32,
  toEmojiAddress,
} from '@degen/sdk';
import type { Activity, ActivityKind, NftItem, Position } from '@degen/types';
import {
  Amount,
  Badge,
  Button,
  EmojiAddress,
  EmptyState,
  MonoValue,
  Select,
  Tabs,
  TimeAgo,
  TokenAvatar,
  formatAbsoluteTime,
  formatBps,
  formatCount,
  formatPct,
  shortAddress,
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
import { activityCsv, collectActivity, csvFileName, CSV_MAX_ROWS } from '../lib/csv';
import {
  useActivityList,
  useNamesOf,
  useNftsOf,
  usePortfolioOf,
  useValidatorList,
  useWalletMeta,
} from '../lib/queries';

export const ACTIVITY_KINDS: ActivityKind[] = [
  'send',
  'receive',
  'swap',
  'curve_buy',
  'curve_sell',
  'create_token',
  'graduated',
  'add_liquidity',
  'remove_liquidity',
  'nft_mint',
  'nft_buy',
  'nft_sell',
  'nft_list',
  'nft_offer',
  'name_register',
  'bridge_in',
  'bridge_out',
  'stake',
  'unstake',
  'claim',
  'other',
];

const kindLabel = (k: ActivityKind) =>
  k
    .replace(/_/g, ' ')
    .replace(/^nft /, 'NFT ')
    .replace(/^\w/, (c) => c.toUpperCase());

export function isActivityKind(v: unknown): v is ActivityKind {
  return typeof v === 'string' && (ACTIVITY_KINDS as string[]).includes(v);
}

const ACTIVITY_COLUMNS: Array<Column<Activity>> = [
  {
    id: 'kind',
    header: 'Type',
    width: '120px',
    cell: (a) => <Badge tone="olive">{kindLabel(a.kind)}</Badge>,
  },
  {
    id: 'summary',
    header: 'What',
    width: 'minmax(220px, 3fr)',
    cell: (a) => (
      <span className={a.success ? undefined : 'text-down'}>
        {cleanText(a.summary, 160)}
        {!a.success && ' (failed)'}
      </span>
    ),
  },
  {
    id: 'tx',
    header: 'Tx',
    width: 'minmax(140px, 1fr)',
    hideOnMobile: true,
    cell: (a) => <Hash value={a.txHash} to={`/tx/${a.txHash}`} />,
  },
  { id: 'age', header: 'Age', width: '64px', align: 'right', cell: (a) => <TimeAgo ts={a.ts} /> },
];

function activityCard(a: Activity) {
  return (
    <>
      <div className="flex items-center justify-between gap-2 pb-1">
        <Badge tone="olive">{kindLabel(a.kind)}</Badge>
        <TimeAgo ts={a.ts} suffix=" ago" />
      </div>
      <p className={a.success ? 'pb-1 text-bone' : 'pb-1 text-down'}>
        {cleanText(a.summary, 160)}
        {!a.success && ' (failed)'}
      </p>
      <CardLine label="Tx">
        <Hash value={a.txHash} to={`/tx/${a.txHash}`} />
      </CardLine>
    </>
  );
}

const POSITION_COLUMNS: Array<Column<Position>> = [
  {
    id: 'token',
    header: 'Token',
    width: 'minmax(180px, 2fr)',
    cell: (p) => (
      <a href={`/token/${p.ta}`} className="inline-flex items-center gap-2">
        <TokenAvatar src={p.image} seed={p.ta} size={20} />
        <span className="text-bone">{cleanText(p.symbol, 16) || '?'}</span>
      </a>
    ),
  },
  {
    id: 'balance',
    header: 'Balance',
    width: 'minmax(140px, 1fr)',
    align: 'right',
    cell: (p) => <Amount value={p.balance} decimals={p.decimals} symbol={null} />,
  },
  {
    id: 'value',
    header: `Value, ${DENOM.display}`,
    width: 'minmax(120px, 1fr)',
    align: 'right',
    hideOnMobile: true,
    cell: (p) => <MonoValue>{cleanText(p.valueQuote, 40)}</MonoValue>,
  },
];

function positionCard(p: Position) {
  return (
    <>
      <a href={`/token/${p.ta}`} className="inline-flex items-center gap-2 pb-1">
        <TokenAvatar src={p.image} seed={p.ta} size={20} />
        <span className="text-bone">{cleanText(p.symbol, 16) || '?'}</span>
      </a>
      <CardLine label="Balance">
        <Amount value={p.balance} decimals={p.decimals} symbol={null} />
      </CardLine>
    </>
  );
}

function NftGrid({ items }: { items: NftItem[] }) {
  if (items.length === 0) return <EmptyState phrase="No NFTs in this wallet." compact />;
  return (
    <ul className="grid grid-cols-2 gap-gap sm:grid-cols-3 lg:grid-cols-6">
      {items.map((n) => (
        <li key={`${n.collection}:${n.id}`} className="scan-card p-2">
          <a href={`/collection/${n.collection}`} className="block">
            <TokenAvatar
              src={n.image}
              seed={`${n.collection}:${n.id}`}
              size={96}
              className="mx-auto"
            />
            <span className="block truncate pt-1 text-13 text-bone">
              {cleanText(n.name, 40) || `#${n.id}`}
            </span>
            <span className="block truncate dg-mono text-12 text-bone-faint">
              #{cleanText(n.id, 20)}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

type AddressTab = 'activity' | 'tokens' | 'nfts' | 'names';

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CsvExport({ address, kind }: { address: string; kind?: ActivityKind }) {
  const { api } = useDegen();
  const [state, setState] = useState<{ busy: boolean; n: number; note: string | null }>({
    busy: false,
    n: 0,
    note: null,
  });
  const run = async () => {
    setState({ busy: true, n: 0, note: null });
    try {
      const { rows, truncated } = await collectActivity(
        (addr, p, signal) => api.activity(addr, p, signal),
        address,
        { kind, max: CSV_MAX_ROWS, onProgress: (n) => setState((s) => ({ ...s, n })) },
      );
      download(activityCsv(rows), csvFileName(address, kind));
      setState({
        busy: false,
        n: rows.length,
        note: truncated
          ? `Exported the latest ${formatCount(rows.length)} rows (the limit).`
          : `Exported ${formatCount(rows.length)} rows.`,
      });
    } catch (e) {
      setState({
        busy: false,
        n: 0,
        note: `Export failed: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" onClick={() => void run()} loading={state.busy}>
        {state.busy ? `Export CSV (${formatCount(state.n)})` : 'Export CSV'}
      </Button>
      {state.note && (
        <span className="text-12 text-bone-dim" role="status">
          {state.note}
        </span>
      )}
    </span>
  );
}

export function AddressPage({
  address,
  kind,
  onKind,
}: {
  address: string;
  kind?: ActivityKind;
  onKind: (k: ActivityKind | undefined) => void;
}) {
  const valid = isAddress(address);
  const portfolio = usePortfolioOf(valid ? address : '');
  const meta = useWalletMeta(valid ? address : '');
  const nfts = useNftsOf(valid ? address : '');
  const names = useNamesOf(valid ? address : '');
  const activity = useActivityList(valid ? address : '', kind);
  const validators = useValidatorList();
  const [tab, setTab] = useState<AddressTab>('activity');

  const operator = useMemo(
    () => (valid ? toBech32(addressBytes(address), BECH32.valAddr) : null),
    [valid, address],
  );
  const validator = validators.data?.find((v) => v.operator === operator) ?? null;

  if (!valid)
    return (
      <NotFound
        what="wallet address"
        hint={`A wallet address is ${BECH32.accAddr}1… of 20 bytes.`}
      />
    );
  const p = portfolio.data;
  const m = meta.data;
  const empty =
    !!p && !!m && m.txCount === 0 && m.firstSeen === null && BigInt(p.native || '0') === 0n;

  return (
    <>
      <PageHead
        mark="Address"
        title={p?.name ? formatName(cleanText(p.name, 24)) : shortAddress(address)}
        actions={<CsvExport address={address} kind={kind} />}
      />
      <section className="scan-card scan-id" aria-label="Address">
        <div className="scan-id__row">
          <span className="scan-id__label">Address</span>
          <span className="scan-id__value">
            <Hash value={address} full />
          </span>
        </div>
        <div className="scan-id__row" data-testid="emoji-address">
          <span className="scan-id__label">Emoji address</span>
          <span className="scan-id__value">
            <EmojiAddress emoji={toEmojiAddress(address)} />
          </span>
        </div>
        {m?.firstFunder && (
          <div className="scan-id__row" data-testid="funded-by">
            <span className="scan-id__label">Funded by</span>
            <span className="scan-id__value">
              <Addr address={m.firstFunder} />
              {m.firstSeen !== null && (
                <span className="text-bone-dim">
                  {' '}
                  · first seen <TimeAgo ts={m.firstSeen} suffix=" ago" />
                </span>
              )}
            </span>
          </div>
        )}
      </section>
      {empty && (
        <EmptyState
          phrase="Nothing here yet."
          hint="This address has no balance and no transactions on this network."
          compact
        />
      )}
      <Section title="Overview">
        {portfolio.isLoading ? (
          <Loading lines={3} />
        ) : portfolio.error ? (
          <LoadError error={portfolio.error} onRetry={() => void portfolio.refetch()} />
        ) : (
          <KV
            items={[
              {
                label: `${DENOM.display} balance`,
                value: <Amount value={p?.native ?? '0'} decimals={DENOM.exponent} coin />,
              },
              { label: 'Tokens', value: <MonoValue>{p?.positions.length ?? 0}</MonoValue> },
              {
                label: 'Txs signed',
                value: <MonoValue>{m ? formatCount(m.txCount) : '—'}</MonoValue>,
              },
              m?.firstSeen
                ? { label: 'First seen', value: <TimeAgo ts={m.firstSeen} suffix=" ago" /> }
                : null,
            ]}
          />
        )}
      </Section>
      {validator && (
        <Section
          title="Validator"
          actions={<InLink to={`/validator/${validator.operator}`}>Details</InLink>}
        >
          <KV
            items={[
              { label: 'Moniker', value: cleanText(validator.moniker, 60) },
              {
                label: 'Voting power',
                value: <Amount value={validator.votingPower} decimals={DENOM.exponent} coin />,
              },
              {
                label: 'Commission',
                value: <MonoValue>{formatBps(validator.commissionBps, 2)}</MonoValue>,
              },
              {
                label: 'Uptime',
                value: <MonoValue>{formatPct(validator.uptimePct, 2)}</MonoValue>,
              },
              {
                label: 'Status',
                value: validator.jailed ? (
                  <Badge tone="down">JAILED</Badge>
                ) : (
                  <Badge tone="olive">{validator.status.toUpperCase()}</Badge>
                ),
              },
            ]}
          />
        </Section>
      )}
      <Tabs<AddressTab>
        label="Address views"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'activity', label: 'Activity' },
          { id: 'tokens', label: 'Tokens', badge: p?.positions.length ?? undefined },
          { id: 'nfts', label: 'NFTs', badge: nfts.data?.items.length ?? undefined },
          { id: 'names', label: 'Names', badge: names.data?.length ?? undefined },
        ]}
      />
      <div className="pt-gap">
        {tab === 'activity' && (
          <Section
            flush
            title="Activity"
            actions={
              <Select
                label="Type"
                hideLabel
                value={kind ?? ''}
                onChange={(e) =>
                  onKind(isActivityKind(e.target.value) ? e.target.value : undefined)
                }
                options={[
                  { value: '', label: 'All types' },
                  ...ACTIVITY_KINDS.map((k) => ({ value: k, label: kindLabel(k) })),
                ]}
              />
            }
          >
            <Rows
              label="Activity"
              rows={activity.items}
              rowKey={(a) => a.id}
              columns={ACTIVITY_COLUMNS}
              card={activityCard}
              loading={activity.isLoading}
              error={activity.error}
              onRetry={() => void activity.refetch()}
              empty={kind ? `No ${kindLabel(kind).toLowerCase()} activity.` : 'No activity yet.'}
              onEndReached={() =>
                activity.hasNextPage &&
                !activity.isFetchingNextPage &&
                void activity.fetchNextPage()
              }
            />
            {activity.hasNextPage && (
              <div className="p-card">
                <Button
                  size="sm"
                  variant="ghost"
                  loading={activity.isFetchingNextPage}
                  onClick={() => void activity.fetchNextPage()}
                >
                  Load more
                </Button>
              </div>
            )}
          </Section>
        )}
        {tab === 'tokens' && (
          <Section flush title="Tokens">
            <Rows
              label="Tokens"
              rows={p?.positions}
              rowKey={(x) => x.ta}
              columns={POSITION_COLUMNS}
              card={positionCard}
              loading={portfolio.isLoading}
              error={portfolio.error}
              empty="No tokens."
            />
          </Section>
        )}
        {tab === 'nfts' && (
          <Section title="NFTs">
            {nfts.isLoading ? (
              <Loading />
            ) : nfts.error ? (
              <LoadError error={nfts.error} onRetry={() => void nfts.refetch()} />
            ) : (
              <NftGrid items={nfts.data?.items ?? []} />
            )}
          </Section>
        )}
        {tab === 'names' && (
          <Section title="Names">
            {names.isLoading ? (
              <Loading />
            ) : names.error ? (
              <LoadError error={names.error} onRetry={() => void names.refetch()} />
            ) : (names.data ?? []).length === 0 ? (
              <EmptyState phrase="No names owned." compact />
            ) : (
              <ul className="flex flex-col gap-1">
                {(names.data ?? []).map((n) => (
                  <li
                    key={n.name}
                    className="flex items-center justify-between gap-2 border-b border-line py-1.5"
                  >
                    <InLink to={`/name/${n.name}`}>{formatName(cleanText(n.name, 24))}</InLink>
                    <span className="flex items-center gap-2 text-13 text-bone-dim">
                      {n.primaryFor === address && <Badge tone="chem">PRIMARY</Badge>}
                      {n.inGrace ? (
                        <Badge tone="wait">GRACE</Badge>
                      ) : (
                        <>expires {formatAbsoluteTime(n.expiresAt)}</>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>
    </>
  );
}
