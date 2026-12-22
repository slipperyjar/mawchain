/**
 * `/my` (P16 §3): the wallet's names with expiry; under 30 days left (or in grace) they are marked
 * `--wait`; several can be renewed in one tx (one MsgRenew per name, total from `Price`).
 */
import { useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import { formatName } from '@degen/sdk/core';
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  ErrorState,
  Eyebrow,
  Skeleton,
  useNow,
} from '@degen/ui';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { Degen, NameAvatar, YearsPicker } from '../components/bits.tsx';
import { useConnect } from '../components/NamesShell.tsx';
import {
  NameStatus,
  useInvalidateNames,
  useNamesParams,
  useOwnedNames,
  usePrices,
  type NameView,
} from '../lib/queries.ts';
import { dateText, isExpiringSoon, untilText } from '../lib/time.ts';
import { useNamesTx } from '../lib/tx.ts';

/** Sum of integer base units; null while any part is unknown. */
export function sumPrices(parts: ReadonlyArray<string | null | undefined>): bigint | null {
  let total = 0n;
  for (const p of parts) {
    if (p === null || p === undefined || !/^\d+$/.test(p)) return null;
    total += BigInt(p);
  }
  return total;
}

/** Soonest expiry first; grace names lead. */
export function sortForRenewal(list: readonly NameView[]): NameView[] {
  return [...list].sort((a, b) => a.expiresAt - b.expiresAt || a.name.localeCompare(b.name));
}

function PageHead({ count }: { count?: number | undefined }) {
  return (
    <header className="nm-pagehead">
      <Eyebrow>{count === undefined ? 'Names' : `${count} name${count === 1 ? '' : 's'}`}</Eyebrow>
      <h1 className="nm-page__title">My names</h1>
    </header>
  );
}

export function MyNamesPage() {
  const wallet = useWallet();
  const { openConnect } = useConnect();
  if (!wallet.address) {
    return (
      <div className="nm-page">
        <PageHead />
        <EmptyState
          phrase="Connect to see your names."
          action={
            <Button variant="primary" onClick={openConnect}>
              Connect wallet
            </Button>
          }
        />
      </div>
    );
  }
  return <Owned address={wallet.address} />;
}

function Owned({ address }: { address: string }) {
  const owned = useOwnedNames(address);
  const params = useNamesParams();
  const now = useNow(60_000);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [years, setYears] = useState(1);
  const tx = useNamesTx();
  const invalidate = useInvalidateNames();
  const list = useMemo(() => sortForRenewal(owned.data ?? []), [owned.data]);
  const chosen = list.filter((n) => picked.has(n.name)).map((n) => n.name);
  const prices = usePrices(chosen, years);
  const total = sumPrices(prices.map((p) => p.data?.price?.amount));

  const toggle = (name: string, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(name);
      else next.delete(name);
      return next;
    });

  const renewAll = async () => {
    if (chosen.length === 0) return;
    const r = await tx.run(
      chosen.map((name) => msgs.names.renew({ payer: address, name, years })),
      `Renew ${chosen.length} name${chosen.length === 1 ? '' : 's'}`,
    );
    if (r) {
      invalidate({ names: chosen, addresses: [address] });
      setPicked(new Set());
    }
  };

  return (
    <div className="nm-page">
      <PageHead count={owned.data?.length} />
      {owned.isLoading ? (
        <Skeleton height={160} />
      ) : owned.isError ? (
        <ErrorState
          message="The chain did not answer. Try again."
          onRetry={() => void owned.refetch()}
        />
      ) : list.length === 0 ? (
        <EmptyState
          phrase="No names on this wallet yet."
          action={
            <Link to="/" className="dg-btn dg-btn--primary dg-btn--filled dg-btn--md">
              <span className="dg-btn__content">
                <span className="dg-btn__label">Claim name</span>
              </span>
            </Link>
          }
        />
      ) : (
        <>
          <ul className="nm-owned" aria-label="Your names">
            {list.map((n) => {
              const grace = n.status === NameStatus.NAME_STATUS_GRACE;
              const soon = grace || isExpiringSoon(n.expiresAt, now);
              return (
                <li key={n.name} className={`nm-owned__row${soon ? ' nm-owned__row--wait' : ''}`}>
                  <Checkbox
                    checked={picked.has(n.name)}
                    onChange={(v) => toggle(n.name, v)}
                    label={<span className="dg-sr-only">Renew {formatName(n.name)}</span>}
                  />
                  <NameAvatar name={n.name} avatar={n.records.avatar} verified={false} size={36} />
                  <Link to="/$name" params={{ name: n.name }} className="nm-owned__name">
                    {formatName(n.name)}
                  </Link>
                  <span className="nm-owned__badges">
                    {n.primary && <Badge tone="chem">Primary</Badge>}
                    {grace ? (
                      <Badge tone="wait">In grace</Badge>
                    ) : (
                      soon && <Badge tone="wait">Expiring soon</Badge>
                    )}
                  </span>
                  <span className={`nm-owned__exp dg-mono${soon ? ' nm-wait' : ''}`}>
                    {dateText(n.expiresAt)}
                    <span className="nm-muted">
                      {' '}
                      · {grace ? 'expired' : untilText(n.expiresAt, now)}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          <section className="nm-bulk" aria-label="Renew selected names">
            <div className="nm-bulk__row">
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setPicked(
                    new Set(
                      list
                        .filter(
                          (n) =>
                            n.status === NameStatus.NAME_STATUS_GRACE ||
                            isExpiringSoon(n.expiresAt, now),
                        )
                        .map((n) => n.name),
                    ),
                  )
                }
              >
                Select expiring
              </Button>
              <YearsPicker
                value={years}
                onChange={setYears}
                maxYears={params.data?.maxYears}
                label="Renew term"
              />
            </div>
            <div className="nm-bulk__row">
              <span className="nm-muted">
                {chosen.length} selected · total {chosen.length ? <Degen value={total} /> : '—'}
              </span>
              <Button
                variant="primary"
                onClick={() => void renewAll()}
                loading={tx.isBusy}
                disabled={chosen.length === 0 || total === null}
              >
                Renew selected
              </Button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
