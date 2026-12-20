/** Small shared pieces of the names app. */
import { DENOM } from '@degen/config';
import { formatName } from '@degen/sdk/core';
import { Amount, SegmentedControl, TokenAvatar, cleanMultiline } from '@degen/ui';
import { AlertTriangle, AtSign, Globe, Send } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNftItem } from '../lib/queries.ts';
import { linkLabel, parseAvatar, safeHref } from '../lib/records.ts';
import type { namesV1 } from '@degen/proto-ts';

export const UI_MAX_YEARS = 5;

export function YearsPicker({
  value,
  onChange,
  maxYears,
  label = 'Term',
}: {
  value: number;
  onChange: (y: number) => void;
  maxYears: number | undefined;
  label?: string;
}) {
  const n = Math.max(1, Math.min(UI_MAX_YEARS, maxYears ?? UI_MAX_YEARS));
  return (
    <SegmentedControl
      label={label}
      value={String(value)}
      onChange={(v) => onChange(Number(v))}
      options={Array.from({ length: n }, (_, i) => ({
        value: String(i + 1),
        label: `${i + 1} yr`,
        ariaLabel: `${i + 1} year${i === 0 ? '' : 's'}`,
      }))}
    />
  );
}

export function Degen({ value }: { value: string | bigint | null | undefined }) {
  return <Amount value={value} decimals={DENOM.exponent} coin />;
}

/**
 * The name's avatar: the NFT image only while the chain reports `avatar_verified` (the owner still
 * holds that NFT); otherwise the camo seeded by the name.
 */
export function NameAvatar({
  name,
  avatar,
  verified,
  size = 64,
}: {
  name: string;
  avatar: string;
  verified: boolean;
  size?: number;
}) {
  const ref = verified ? parseAvatar(avatar) : null;
  const item = useNftItem(ref);
  return (
    <TokenAvatar
      src={ref ? (item.data?.image ?? null) : null}
      seed={formatName(name)}
      alt={ref && item.data ? `${formatName(name)} avatar: ${item.data.name}` : ''}
      size={size}
      className="nm-avatar"
    />
  );
}

function RecordLink({ icon, url, label }: { icon: ReactNode; url: string; label: string }) {
  const href = safeHref(url);
  return (
    <li className="nm-records__row">
      <span className="nm-records__icon" aria-hidden>
        {icon}
      </span>
      <span className="dg-mark nm-records__key">{label}</span>
      {href ? (
        <a
          className="nm-records__value"
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
        >
          {linkLabel(url)}
        </a>
      ) : (
        <span className="nm-records__value">{linkLabel(url)}</span>
      )}
    </li>
  );
}

/** Records as plain text and https links (user text is untrusted: no HTML, invisible chars stripped). */
export function RecordsView({ records }: { records: namesV1.Records }) {
  const empty = !records.x && !records.telegram && !records.website && !records.text;
  if (empty) return <p className="nm-muted">No records set.</p>;
  return (
    <div className="nm-records">
      {records.text && <p className="nm-records__text">{cleanMultiline(records.text)}</p>}
      <ul className="nm-records__list">
        {records.x && (
          <RecordLink icon={<AtSign size={14} strokeWidth={1.5} />} url={records.x} label="X" />
        )}
        {records.telegram && (
          <RecordLink
            icon={<Send size={14} strokeWidth={1.5} />}
            url={records.telegram}
            label="Telegram"
          />
        )}
        {records.website && (
          <RecordLink
            icon={<Globe size={14} strokeWidth={1.5} />}
            url={records.website}
            label="Website"
          />
        )}
      </ul>
    </div>
  );
}

export function LookalikeNotice({ name, of }: { name: string; of: string }) {
  return (
    <div className="nm-notice nm-notice--wait" role="note">
      <AlertTriangle size={16} strokeWidth={1.5} aria-hidden />
      <p>
        <strong>{formatName(name)}</strong> looks like the verified name{' '}
        <strong>{formatName(of)}</strong>. It is a different name with a different owner: check the
        address before you send anything.
      </p>
    </div>
  );
}
