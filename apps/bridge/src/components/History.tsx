/**
 * Bridge history: this browser's transfers first (they exist before the indexer sees them), then
 * the connected chain wallet's `bridge_in` / `bridge_out` activity from the indexer.
 */
import { Link } from '@tanstack/react-router';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { useActivity, useWallet } from '@degen/react';
import { cleanText } from '@degen/sdk/core';
import type { Activity } from '@degen/types';
import {
  Amount,
  Button,
  EmptyState,
  ErrorState,
  NotchedCard,
  SkeletonText,
  TimeAgo,
  links,
} from '@degen/ui';
import { useTransfers } from '../hooks/transfers.ts';
import { DEGEN_NAME, assetByTA, sideName } from '../lib/networks.ts';
import { StateTag } from './PageHead.tsx';
import type { LocalTransfer } from '../lib/pending.ts';
import { openConnect } from '../shell/connect.ts';

const KINDS = ['bridge_in', 'bridge_out'] as const;

function LocalRow({ t }: { t: LocalTransfer }) {
  return (
    <li className="bridge-hist">
      <span className="bridge-hist__icon" aria-hidden>
        {t.dir === 'in' ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
      </span>
      <span className="bridge-hist__main">
        <Link to="/tx/$id" params={{ id: t.id }} className="bridge-link">
          {t.dir === 'in' ? `From ${sideName(t.chain)}` : `To ${sideName(t.chain)}`}
        </Link>
        <TimeAgo ts={t.createdAt} suffix=" ago" className="bridge-hist__when" />
      </span>
      <Amount value={t.amount} decimals={t.decimals} symbol={t.symbol} />
      <StateTag tone={t.failed ? 'down' : t.done ? 'ok' : 'live'}>
        {t.failed ? 'Failed' : t.done ? 'Arrived' : 'In flight'}
      </StateTag>
    </li>
  );
}

function ActivityRow({ a }: { a: Activity }) {
  const moved = a.amounts[0];
  const asset = moved ? assetByTA(moved.denom) : null;
  return (
    <li className="bridge-hist">
      <span className="bridge-hist__icon" aria-hidden>
        {a.kind === 'bridge_in' ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
      </span>
      <span className="bridge-hist__main">
        {a.txHash ? (
          <a className="bridge-link" href={links().scan.tx(a.txHash)}>
            {cleanText(a.summary, 120)}
          </a>
        ) : (
          <a className="bridge-link" href={links().scan.block(a.height)}>
            {cleanText(a.summary, 120)}
          </a>
        )}
        <TimeAgo ts={a.ts} suffix=" ago" className="bridge-hist__when" />
      </span>
      {moved && (
        <Amount
          value={moved.amount}
          decimals={asset?.decimals ?? 0}
          symbol={asset?.symbol ?? null}
        />
      )}
      {!a.success && <StateTag tone="down">Failed</StateTag>}
    </li>
  );
}

export function History({ limit }: { limit?: number }) {
  const wallet = useWallet();
  const local = useTransfers((s) => s.list);
  const addr = wallet.account?.address ?? null;
  const q = useActivity(addr, KINDS);
  const shownLocal = limit ? local.slice(0, limit) : local;
  const shownChain = limit ? q.activity.slice(0, limit) : q.activity;
  return (
    <div className="grid gap-4">
      <NotchedCard title="This browser" className="bridge-card">
        {shownLocal.length === 0 ? (
          <EmptyState
            compact
            phrase="No transfers yet."
            hint="Transfers you send from here show up first."
          />
        ) : (
          <ul className="grid">
            {shownLocal.map((t) => (
              <LocalRow key={t.id} t={t} />
            ))}
          </ul>
        )}
      </NotchedCard>
      <NotchedCard title={`${DEGEN_NAME} wallet`} className="bridge-card">
        {!addr ? (
          <EmptyState
            compact
            phrase="No wallet connected."
            hint="Connect a wallet to see its bridge history."
            action={
              <Button size="sm" variant="secondary" onClick={openConnect}>
                Connect
              </Button>
            }
          />
        ) : q.isLoading ? (
          <SkeletonText lines={3} />
        ) : q.isError ? (
          <ErrorState
            compact
            title="History unavailable"
            message="The indexer did not answer."
            onRetry={() => void q.refetch()}
          />
        ) : shownChain.length === 0 ? (
          <EmptyState
            compact
            phrase="Nothing bridged yet."
            hint="Mints and withdrawals appear once indexed."
          />
        ) : (
          <>
            <ul className="grid">
              {shownChain.map((a) => (
                <ActivityRow key={`${a.id}`} a={a} />
              ))}
            </ul>
            {!limit && q.hasMore && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void q.loadMore()}
                loading={q.isFetchingNextPage}
              >
                Load more
              </Button>
            )}
          </>
        )}
      </NotchedCard>
    </div>
  );
}
