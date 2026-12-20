/**
 * Token page tabs (P12 §2): Transactions (side, min amount and maker filters; clicking a maker
 * filters to that maker), Top traders, Holders (top 100), Pools, Info.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { DENOM } from '@degen/config';
import { useDebounced, useHolders, useTopTraders, useTrades } from '@degen/react';
import { links } from '@degen/sdk/links';
import { parseAmountInput, sanitizeAmountTyping } from '@degen/sdk/amount';
import { parseAccountInput, toEmojiAddress } from '@degen/sdk/core';
import type { Address, Pool, TokenWithStats, TopTrader } from '@degen/types';
import {
  AddressInput,
  AddressLabel,
  Amount,
  Badge,
  Compact,
  DataTable,
  EmojiAddress,
  EmptyState,
  HolderBars,
  IconButton,
  Input,
  SegmentedControl,
  TradeFeed,
  cleanMultiline,
  cleanText,
  compareDec,
  formatAbsoluteTime,
  formatAmount,
  formatBps,
  formatCount,
  formatPct,
  safeHttpUrl,
  shortAddress,
  urlHost,
  type Column,
} from '@degen/ui';
import { useTokenPools } from '../../data/tokens';
import { errorText } from '../../lib/errors';

// ------------------------------------------------------------------------------- transactions

type SideFilter = 'all' | 'buy' | 'sell';

/** Min amount typed in DEGEN → base units, or undefined when empty or invalid. */
export function minQuoteOf(input: string): string | undefined {
  const v = parseAmountInput(input, DENOM.exponent);
  return v !== null && v > 0n ? v.toString() : undefined;
}

export function TradesTab({
  token,
  maker,
  onMaker,
}: {
  token: TokenWithStats;
  maker: Address | null;
  onMaker: (a: Address | null) => void;
}) {
  const [side, setSide] = useState<SideFilter>('all');
  const [minInput, setMinInput] = useState('');
  const [minDebounced] = useDebounced(minInput, 350);
  const [makerInput, setMakerInput] = useState('');
  const q = useTrades(token.ta, {
    side: side === 'all' ? undefined : side,
    minQuote: minQuoteOf(minDebounced),
    trader: maker ?? undefined,
    limit: 100,
  });
  const symbol = cleanText(token.symbol, 12) || '???';
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <SegmentedControl<SideFilter>
          label="Side"
          size="sm"
          value={side}
          onChange={setSide}
          options={[
            { value: 'all', label: 'All' },
            { value: 'buy', label: 'Buys' },
            { value: 'sell', label: 'Sells' },
          ]}
        />
        <Input
          label={`Min ${DENOM.display}`}
          hideLabel
          placeholder={`Min ${DENOM.display}`}
          inputMode="decimal"
          mono
          value={minInput}
          onChange={(e) => setMinInput(sanitizeAmountTyping(e.target.value, DENOM.exponent))}
          wrapperClassName="w-36"
        />
        {maker ? (
          <span className="chip chip--chem gap-1.5 py-0.5 pl-3 pr-0.5 text-13">
            <span className="mark">Maker</span>
            <AddressLabel address={maker} href={null} copy={false} />
            <EmojiAddress emoji={toEmojiAddress(maker)} display="short" copy={false} />
            <IconButton size="sm" label="Show all makers" onClick={() => onMaker(null)}>
              <X size={14} strokeWidth={1.5} />
            </IconButton>
          </span>
        ) : (
          // a pasted maw1… or emoji address filters at once; the chip above replaces the field
          <AddressInput
            label="Maker"
            hideLabel
            hint={null}
            placeholder="Maker: maw1… or emoji"
            value={makerInput}
            onValueChange={setMakerInput}
            parse={parseAccountInput}
            onResolved={(a) => {
              if (!a) return;
              setMakerInput('');
              onMaker(a);
            }}
            wrapperClassName="w-full sm:w-72"
          />
        )}
      </div>
      <TradeFeed
        trades={q.trades}
        tokenDecimals={token.decimals}
        tokenSymbol={symbol}
        loading={q.isLoading}
        error={q.error ? errorText(q.error) : null}
        onRetry={() => void q.refetch()}
        onEndReached={q.hasMore ? () => void q.loadMore() : undefined}
        onTraderClick={(a) => onMaker(maker === a ? null : a)}
        activeTrader={maker}
        height={520}
      />
    </div>
  );
}

// ------------------------------------------------------------------------------- top traders

export function TradersTab({
  token,
  onMaker,
}: {
  token: TokenWithStats;
  onMaker: (a: Address) => void;
}) {
  const q = useTopTraders(token.ta, 100);
  const symbol = cleanText(token.symbol, 12) || '???';
  const columns = useMemo<Array<Column<TopTrader>>>(
    () => [
      {
        id: 'rank',
        header: '#',
        width: '40px',
        hideOnMobile: true,
        cell: (_r, i) => <span className="font-mono text-bone-faint">{i + 1}</span>,
      },
      {
        id: 'trader',
        header: 'Trader',
        width: 'minmax(150px, 1.6fr)',
        cell: (r) => <AddressLabel address={r.address} name={r.name} copy={false} />,
      },
      {
        id: 'pnl',
        header: 'PnL',
        align: 'right',
        sortDescFirst: true,
        sort: (a, b) => compareDec(a.pnlQuote, b.pnlQuote),
        cell: (r) => (
          <Compact
            value={r.pnlQuote}
            suffix={DENOM.display}
            tone={
              compareDec(r.pnlQuote, '0') > 0
                ? 'up'
                : compareDec(r.pnlQuote, '0') < 0
                  ? 'down'
                  : undefined
            }
          />
        ),
      },
      {
        id: 'bought',
        header: 'Bought',
        align: 'right',
        sortDescFirst: true,
        sort: (a, b) => compareDec(a.boughtQuote, b.boughtQuote),
        cell: (r) => <Compact value={r.boughtQuote} />,
      },
      {
        id: 'sold',
        header: 'Sold',
        align: 'right',
        sortDescFirst: true,
        hideOnMobile: true,
        sort: (a, b) => compareDec(a.soldQuote, b.soldQuote),
        cell: (r) => <Compact value={r.soldQuote} />,
      },
      {
        id: 'balance',
        header: `Balance, ${symbol}`,
        align: 'right',
        hideOnMobile: true,
        cell: (r) => (
          <span className="font-mono tabular">
            {formatAmount(r.balance, token.decimals, { compact: true })}
          </span>
        ),
      },
      {
        id: 'trades',
        header: 'Trades',
        align: 'right',
        width: '72px',
        sortDescFirst: true,
        sort: (a, b) => a.trades - b.trades,
        cell: (r) => <span className="font-mono tabular">{formatCount(r.trades)}</span>,
      },
    ],
    [symbol, token.decimals],
  );
  return (
    <DataTable
      label="Top traders"
      columns={columns}
      rows={q.traders}
      rowKey={(r) => r.address}
      loading={q.isLoading}
      error={q.error ? errorText(q.error) : undefined}
      onRetry={() => void q.refetch()}
      onRowClick={(r) => onMaker(r.address)}
      height={520}
      empty={
        <EmptyState compact phrase="No traders yet." hint="PnL shows after the first trades." />
      }
    />
  );
}

// ------------------------------------------------------------------------------- holders

export function HoldersTab({ token }: { token: TokenWithStats }) {
  const q = useHolders(token.ta, 100);
  return (
    <div className="grid gap-2">
      <p className="m-0 text-12 text-bone-faint">
        Top 100 of {formatCount(token.stats.holders)} holders. Shares are of the circulating supply;
        the curve, pools and burn are tagged.
      </p>
      <div className="max-h-[560px] overflow-y-auto overscroll-contain pr-1">
        <HolderBars
          holders={q.holders}
          limit={100}
          loading={q.isLoading}
          error={q.error ? errorText(q.error) : null}
          onRetry={() => void q.refetch()}
        />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------- pools

export function PoolsTab({ token }: { token: TokenWithStats }) {
  const q = useTokenPools(token.ta);
  const symbol = cleanText(token.symbol, 12) || '???';
  const columns = useMemo<Array<Column<Pool>>>(
    () => [
      {
        id: 'pool',
        header: 'Pool',
        width: 'minmax(120px, 1fr)',
        cell: (p) => (
          <span className="flex items-center gap-2">
            <a
              className="font-mono text-bone underline-offset-4 hover:underline"
              href={links().swap.pool(p.id)}
            >
              #{p.id}
            </a>
            {p.source === 'graduation' && <Badge kind="GRADUATED" />}
          </span>
        ),
      },
      {
        id: 'reserves',
        header: 'Reserves',
        width: 'minmax(160px, 1.4fr)',
        cell: (p) => {
          const tokenFirst = p.denom0 === token.denom;
          const tok = tokenFirst ? p.reserve0 : p.reserve1;
          const quote = tokenFirst ? p.reserve1 : p.reserve0;
          return (
            <span className="font-mono tabular text-13">
              {formatAmount(tok, token.decimals, { compact: true })} {symbol} ·{' '}
              <Amount value={quote} decimals={DENOM.exponent} format={{ compact: true }} />
            </span>
          );
        },
      },
      {
        id: 'tvl',
        header: 'TVL',
        align: 'right',
        sort: (a, b) => compareDec(a.stats.tvlQuote, b.stats.tvlQuote),
        cell: (p) => <Compact value={p.stats.tvlQuote} suffix={DENOM.display} />,
      },
      {
        id: 'vol',
        header: 'Volume 24h',
        align: 'right',
        hideOnMobile: true,
        cell: (p) => <Compact value={p.stats.volumeQuote24h} />,
      },
      {
        id: 'fee',
        header: 'Fee',
        align: 'right',
        width: '72px',
        hideOnMobile: true,
        cell: (p) => <span className="font-mono">{formatBps(p.feeBps, 2)}</span>,
      },
      {
        id: 'apr',
        header: 'APR',
        align: 'right',
        width: '80px',
        cell: (p) =>
          p.stats.aprPct === null ? (
            <span className="mark">—</span>
          ) : (
            <span className="font-mono tabular">{formatPct(p.stats.aprPct)}</span>
          ),
      },
    ],
    [symbol, token.decimals, token.denom],
  );
  if (token.status === 'curve')
    return (
      <EmptyState
        compact
        phrase="Still on the curve."
        hint="A pool opens when the curve completes and the token graduates."
      />
    );
  return (
    <DataTable
      label="Pools"
      columns={columns}
      rows={q.data}
      rowKey={(p) => String(p.id)}
      loading={q.isLoading}
      error={q.error ? errorText(q.error) : undefined}
      onRetry={() => void q.refetch()}
      height={360}
      empty={<EmptyState compact phrase="No pools yet." />}
    />
  );
}

// ------------------------------------------------------------------------------- info

const ORIGIN_LABEL: Record<TokenWithStats['origin'], string> = {
  native: 'Native',
  launchpad: 'Launchpad',
  standard: 'Standard token',
  bridge: 'Bridged',
  ibc: 'IBC',
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-3 border-b border-line py-2 last:border-b-0">
      <dt className="mark self-center">{label}</dt>
      <dd className="m-0 min-w-0 break-words text-14 text-bone">{children}</dd>
    </div>
  );
}

export function InfoTab({ token }: { token: TokenWithStats }) {
  const description = cleanMultiline(token.description, 2000);
  const socials = (
    [
      ['X', token.socials.x],
      ['Telegram', token.socials.telegram],
      ['Website', token.socials.website],
    ] as const
  ).flatMap(([label, url]) => {
    const safe = safeHttpUrl(url);
    return safe ? [{ label, url: safe }] : [];
  });
  return (
    <dl className="m-0">
      <Row label="Description">
        {description ? (
          <p className="m-0 whitespace-pre-line text-bone-dim">{description}</p>
        ) : (
          <span className="text-bone-faint">No description.</span>
        )}
      </Row>
      <Row label="Socials">
        {socials.length === 0 ? (
          <span className="text-bone-faint">None listed.</span>
        ) : (
          <span className="flex flex-wrap gap-3">
            {socials.map((s) => (
              <a
                key={s.label}
                href={s.url}
                target="_blank"
                rel="noopener noreferrer nofollow ugc"
                className="underline-offset-4 hover:underline"
              >
                {s.label} <span className="text-bone-faint">{urlHost(s.url)}</span>
              </a>
            ))}
          </span>
        )}
      </Row>
      <Row label="Creator">
        {token.creator ? (
          <span className="grid gap-1">
            <AddressLabel address={token.creator} name={token.creatorName} />
            <EmojiAddress emoji={toEmojiAddress(token.creator)} display="short" />
          </span>
        ) : (
          <span className="text-bone-faint">None</span>
        )}
      </Row>
      {token.ta && (
        <Row label="Token address">
          <AddressLabel address={token.ta} kind="ta" />
        </Row>
      )}
      <Row label="Denom">
        <span className="font-mono text-13 text-bone-dim" title={token.denom}>
          {token.denom.length > 24 ? shortAddress(token.denom) : token.denom}
        </span>
      </Row>
      <Row label="Created">
        <span className="font-mono text-13">
          {formatAbsoluteTime(token.createdAt)} ·{' '}
          <a
            className="underline-offset-4 hover:underline"
            href={links().scan.block(token.createdHeight)}
          >
            block {formatCount(token.createdHeight)}
          </a>
        </span>
      </Row>
      <Row label="Origin">
        {ORIGIN_LABEL[token.origin]}
        {token.originChain && (
          <span className="text-bone-dim"> · {cleanText(token.originChain, 32)}</span>
        )}
      </Row>
      <Row label="Supply">
        <Amount
          value={token.totalSupply}
          decimals={token.decimals}
          symbol={cleanText(token.symbol, 12) || undefined}
        />
      </Row>
      <Row label="Decimals">
        <span className="font-mono">{token.decimals}</span>
      </Row>
    </dl>
  );
}
