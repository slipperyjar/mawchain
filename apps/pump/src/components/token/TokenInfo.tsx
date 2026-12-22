/**
 * Coin info (P11 §3): description (text only), socials with their domain shown and opened with
 * `rel="noopener noreferrer"` (only http(s) links survive `safeHttpUrl`), the TA with copy, the
 * creator's profile, the launch date, "Open in" and the report button.
 */
import type { TokenWithStats } from '@degen/types';
import {
  AddressLabel,
  Button,
  OpenIn,
  cleanMultiline,
  formatAbsoluteTime,
  safeHttpUrl,
  urlHost,
} from '@degen/ui';
import { ExternalLink, Flag } from 'lucide-react';
import { ProfileLink } from '../ProfileLink';

const SOCIALS = [
  ['x', 'X'],
  ['telegram', 'Telegram'],
  ['website', 'Website'],
] as const;

export function TokenInfo({ token, onReport }: { token: TokenWithStats; onReport: () => void }) {
  const about = token.description ? cleanMultiline(token.description) : '';
  const socials = SOCIALS.flatMap(([key, label]) => {
    const url = safeHttpUrl(token.socials[key]);
    return url ? [{ key, label, url, host: urlHost(url) }] : [];
  });
  return (
    <div className="grid gap-4">
      {about ? (
        <p className="m-0 whitespace-pre-line break-words text-14 text-bone-dim">{about}</p>
      ) : (
        <p className="m-0 text-14 text-bone-faint">No description.</p>
      )}
      {socials.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0">
          {socials.map((s) => (
            <li key={s.key} className="flex items-center justify-between gap-3 text-14">
              <span className="text-bone-faint">{s.label}</span>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 items-center gap-1"
              >
                <span className="truncate">{s.host}</span>
                <ExternalLink size={14} strokeWidth={1.5} aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      )}
      <dl className="dg-kv m-0">
        <div className="dg-kv__row">
          <dt>Token address</dt>
          <dd>{token.ta && <AddressLabel address={token.ta} kind="ta" />}</dd>
        </div>
        <div className="dg-kv__row">
          <dt>Creator</dt>
          <dd>
            {token.creator ? <ProfileLink address={token.creator} name={token.creatorName} /> : '—'}
          </dd>
        </div>
        <div className="dg-kv__row">
          <dt>Launched</dt>
          <dd className="dg-mono">{formatAbsoluteTime(token.createdAt)}</dd>
        </div>
        <div className="dg-kv__row">
          <dt>Block</dt>
          <dd className="dg-mono">{token.createdHeight}</dd>
        </div>
      </dl>
      {token.ta && (
        <OpenIn ta={token.ta} origin={token.origin} status={token.status} current="pump" />
      )}
      <div>
        <Button
          size="sm"
          variant="ghost"
          icon={<Flag size={14} strokeWidth={1.5} />}
          onClick={onReport}
        >
          Report coin
        </Button>
      </div>
    </div>
  );
}
