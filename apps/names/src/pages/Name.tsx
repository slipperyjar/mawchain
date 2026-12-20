/**
 * `/$name` (P16 §3): owner, expiry, records and primary status; the owner gets Renew, Transfer,
 * Set primary and Edit records. The avatar NFT shows only while the owner still holds it.
 */
import { useName, useWallet } from '@degen/react';
import { formatName } from '@degen/sdk/core';
import {
  AddressLabel,
  Badge,
  EmptyState,
  ErrorState,
  NotchedCard,
  Skeleton,
  useNow,
} from '@degen/ui';
import { Link, useParams } from '@tanstack/react-router';
import { LookalikeNotice, NameAvatar, RecordsView } from '../components/bits.tsx';
import { OwnerActions } from '../components/OwnerActions.tsx';
import { NameStatus, useNameRecord, useNamesParams } from '../lib/queries.ts';
import { checkName, lookalikeOf } from '../lib/rules.ts';
import { dateText, isExpiringSoon, untilText } from '../lib/time.ts';
import { VERIFIED_NAMES } from '../lib/verified.ts';

export function NamePage() {
  const { name: param } = useParams({ from: '/$name' });
  const check = checkName(param);
  if (!check.valid) {
    return (
      <main className="nm-page">
        <ErrorState
          title="Not a valid name"
          message={`Names are 3–20 characters of a–z, 0–9 and inner hyphens. Unicode and punycode are refused.`}
        />
        <Link to="/" className="nm-link">
          Back to search
        </Link>
      </main>
    );
  }
  return <NameView name={check.name} />;
}

function NameView({ name }: { name: string }) {
  const record = useNameRecord(name);
  const params = useNamesParams();
  const wallet = useWallet();
  const now = useNow(60_000);
  const owner = useName(record.data?.owner ?? null);
  const lookalike = lookalikeOf(name, VERIFIED_NAMES);

  if (record.isLoading) {
    return (
      <main className="nm-page">
        <Skeleton height={180} />
      </main>
    );
  }
  if (record.isError) {
    return (
      <main className="nm-page">
        <ErrorState
          message="The chain did not answer. Try again."
          onRetry={() => void record.refetch()}
        />
      </main>
    );
  }
  const v = record.data;
  if (!v) {
    return (
      <main className="nm-page">
        {lookalike && <LookalikeNotice name={name} of={lookalike} />}
        <EmptyState
          phrase={`Nobody holds ${formatName(name)} yet.`}
          action={
            <Link
              to="/"
              search={{ q: name }}
              className="dg-btn dg-btn--primary dg-btn--filled dg-btn--md"
            >
              <span className="dg-btn__content">
                <span className="dg-btn__label">Claim name</span>
              </span>
            </Link>
          }
        />
      </main>
    );
  }

  const grace = v.status === NameStatus.NAME_STATUS_GRACE;
  const soon = !grace && isExpiringSoon(v.expiresAt, now);
  const isOwner = wallet.address !== null && wallet.address === v.owner;
  const graceEnd = v.expiresAt + (params.data?.gracePeriodMs ?? 0);

  return (
    <main className="nm-page">
      {lookalike && <LookalikeNotice name={name} of={lookalike} />}
      <header className="nm-name">
        <NameAvatar name={v.name} avatar={v.records.avatar} verified={v.avatarVerified} size={88} />
        <div className="nm-name__text">
          <h1 className="nm-name__title">{formatName(v.name)}</h1>
          <div className="nm-name__badges">
            {v.primary && <Badge tone="chem">Primary</Badge>}
            {grace && <Badge tone="wait">In grace</Badge>}
            {soon && <Badge tone="wait">Expiring soon</Badge>}
            {isOwner && <Badge tone="olive">Yours</Badge>}
          </div>
        </div>
      </header>

      <div className="nm-grid">
        <NotchedCard title="Ownership" marking="TAG">
          <dl className="nm-kv">
            <div>
              <dt className="dg-mark">Owner</dt>
              <dd>
                <AddressLabel address={v.owner} name={owner.name} />
              </dd>
            </div>
            <div>
              <dt className="dg-mark">{grace ? 'Expired' : 'Expires'}</dt>
              <dd className={soon || grace ? 'nm-wait' : undefined}>
                {dateText(v.expiresAt)}{' '}
                {!grace && <span className="nm-muted">({untilText(v.expiresAt, now)})</span>}
              </dd>
            </div>
            {grace && (
              <div>
                <dt className="dg-mark">Grace ends</dt>
                <dd className="nm-wait">
                  {dateText(graceEnd)}{' '}
                  <span className="nm-muted">({untilText(graceEnd, now)})</span>
                </dd>
              </div>
            )}
            <div>
              <dt className="dg-mark">Resolves to</dt>
              <dd className="dg-mono nm-break">{v.address ?? 'Nothing while in grace'}</dd>
            </div>
          </dl>
        </NotchedCard>
        <NotchedCard title="Records" marking="REC">
          <RecordsView records={v.records} />
          {v.records.avatar && !v.avatarVerified && (
            <p className="nm-fine">
              The avatar NFT is no longer held by the owner, so it is not shown.
            </p>
          )}
        </NotchedCard>
      </div>

      {isOwner && <OwnerActions view={v} />}
    </main>
  );
}
