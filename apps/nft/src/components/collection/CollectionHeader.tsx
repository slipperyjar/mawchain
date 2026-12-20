/**
 * Collection header (P15 §1): banner, avatar, name, creator, royalty, transferability, stats,
 * and the "Possible imitation" warning for an unverified collection that reads like a verified one
 * (P15 §5). Every text field is untrusted creator input: cleaned, rendered as text.
 */
import type { NftCollection } from '@degen/types';
import { Badge, cleanMultiline, cleanText, CopyButton, formatBps, formatCount } from '@degen/ui';
import { TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useImitation } from '../../hooks/useVerified';
import { Degen } from '../Degen';
import { NftImage } from '../NftImage';
import { ProfileLink } from '../ProfileLink';

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <span className="mark">{label}</span>
      <span className="text-16 text-bone">{children}</span>
    </div>
  );
}

export function CollectionHeader({ c, actions }: { c: NftCollection; actions?: ReactNode }) {
  const imitation = useImitation(c);
  const [more, setMore] = useState(false);
  const name = cleanText(c.name, 64) || c.symbol;
  const about = cleanMultiline(c.description, 1000);
  return (
    <header className="grid gap-4">
      <div className="relative">
        {c.banner ? (
          <NftImage
            src={c.banner}
            alt=""
            ratio="banner"
            loading="eager"
            className="min-h-24 border border-line"
          />
        ) : (
          // no banner yet: a low hatched strip instead of a full-size empty frame
          <div className="crosses h-24 border border-line bg-mud-900 md:h-32" aria-hidden />
        )}
        <NftImage
          src={c.image}
          alt={name}
          loading="eager"
          className="notch absolute -bottom-8 left-4 w-24 border-2 border-mud-950 md:w-28"
        />
      </div>
      <div className="grid gap-3 pt-6 md:grid-cols-[1fr_auto] md:items-end">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 truncate text-28 font-semibold text-bone">{name}</h1>
            <span className="font-mono text-14 text-bone-faint">{cleanText(c.symbol, 10)}</span>
            {c.verified ? <Badge kind="VERIFIED" /> : <Badge tone="olive">UNVERIFIED</Badge>}
            {!c.transferable && (
              <Badge tone="khaki" title="Soulbound: cannot be transferred, listed or offered on">
                SOULBOUND
              </Badge>
            )}
            {!c.revealed && <Badge tone="wait">UNREVEALED</Badge>}
            {c.hidden && <Badge kind="HIDDEN" />}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-13 text-bone-faint">
            <span>
              by <ProfileLink address={c.creator} name={c.creatorName} />
            </span>
            <span>Royalty {formatBps(c.royaltyBps, 2)}</span>
            <span className="inline-flex items-center gap-1 font-mono">
              {c.address.slice(0, 12)}…{c.address.slice(-6)}
              <CopyButton value={c.address} label="Copy collection address" />
            </span>
          </div>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>

      {imitation && (
        <div
          role="alert"
          className="flex items-start gap-2 border border-down bg-down-soft p-3 text-14 text-bone"
        >
          <TriangleAlert
            size={18}
            strokeWidth={1.5}
            className="mt-0.5 shrink-0 text-down"
            aria-hidden
          />
          <p className="m-0">
            <strong>Possible imitation.</strong> This unverified collection reads like the verified{' '}
            <a href={`/c/${imitation.address}`} className="text-chem">
              {cleanText(imitation.name, 64)}
            </a>
            . Check the collection address before you buy.
          </p>
        </div>
      )}

      {about && (
        <div className="max-w-[72ch] text-14 text-bone-dim">
          <p className={more ? 'm-0 whitespace-pre-line' : 'm-0 line-clamp-2 whitespace-pre-line'}>
            {about}
          </p>
          {about.length > 160 && (
            <button
              type="button"
              className="mt-1 text-13 text-chem"
              onClick={() => setMore((v) => !v)}
            >
              {more ? 'Less' : 'More'}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-3 gap-4 border-y border-line py-3 md:grid-cols-6">
        <Stat label="Floor">
          <Degen value={c.stats.floor} />
        </Stat>
        <Stat label="24h volume">
          <Degen value={c.stats.volume24h} compact />
        </Stat>
        <Stat label="Total volume">
          <Degen value={c.stats.volumeAll} compact />
        </Stat>
        <Stat label="Owners">
          <span className="font-mono">{formatCount(c.stats.owners)}</span>
        </Stat>
        <Stat label="Listed">
          <span className="font-mono">
            {formatCount(c.stats.listed)}
            {c.minted > 0 && (
              <span className="text-12 text-bone-faint">
                {' '}
                {formatBps(Math.floor((c.stats.listed * 10_000) / c.minted), 1)}
              </span>
            )}
          </span>
        </Stat>
        <Stat label="Minted">
          <span className="font-mono">
            {formatCount(c.minted)} / {formatCount(c.maxSupply)}
          </span>
        </Stat>
      </div>
    </header>
  );
}
