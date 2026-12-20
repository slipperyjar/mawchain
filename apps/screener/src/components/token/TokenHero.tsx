/**
 * Top of the token page (P12 §2): profile banner, TokenHeader with actions, profile links and the
 * OpenIn row. Banner and links are user content: https only, labels cleaned, `ugc` rel.
 */
import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import type { TokenProfile, TokenWithStats } from '@degen/types';
import { Badge, OpenIn, TokenHeader, Tooltip, safeHttpUrl, urlHost } from '@degen/ui';
import { displayLinks } from '../../lib/profile';

export function TokenHero({
  token,
  profile,
  actions,
}: {
  token: TokenWithStats;
  profile: TokenProfile | null | undefined;
  actions: ReactNode;
}) {
  const banner = safeHttpUrl(profile?.banner);
  const plinks = displayLinks(profile);
  const boosted = !!profile && profile.boostScore > 0;
  return (
    <div className="grid gap-gap">
      {banner && (
        <img
          className="token-banner"
          src={banner}
          alt=""
          width={1500}
          height={500}
          decoding="async"
          referrerPolicy="no-referrer"
        />
      )}
      <TokenHeader
        token={token}
        window="h24"
        actions={actions}
        badges={
          boosted ? (
            <Tooltip content="Boosted on testnet. Boosts never affect trending.">
              <span>
                <Badge kind="BOOSTED" />
              </span>
            </Tooltip>
          ) : null
        }
      />
      {plinks.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Project links">
          {plinks.map((l) => (
            <li key={l.url}>
              <a
                href={l.url}
                target="_blank"
                rel="noopener noreferrer nofollow ugc"
                title={urlHost(l.url)}
                className="inline-flex items-center gap-1 border border-line bg-mud-900 px-2 py-1 text-13 text-bone hover:border-line-strong"
              >
                {l.label}
                <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      )}
      {token.ta && (
        <OpenIn ta={token.ta} origin={token.origin} status={token.status} current="screener" />
      )}
    </div>
  );
}
