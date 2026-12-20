/**
 * `/drops/$addr` (P15 §3): the mint page. Art, name, creator, description, mint progress, phases
 * with chain-synced timers, the allowlist check and Mint × N. Right after a deploy it shows the
 * "Launched" seal and a share line.
 */
import { useNftCollection } from '@degen/react';
import { addressKind, ApiError } from '@degen/sdk';
import {
  Badge,
  CopyButton,
  ErrorState,
  Eyebrow,
  Skeleton,
  cleanMultiline,
  cleanText,
  formatBps,
} from '@degen/ui';
import { Check } from 'lucide-react';
import { useParams, useSearch } from '@tanstack/react-router';
import { useImitation } from '../hooks/useVerified';
import { LinkButton } from '../components/LinkButton';
import { MintPanel } from '../components/MintPanel';
import { NftImage } from '../components/NftImage';
import { ProfileLink } from '../components/ProfileLink';
import { NotFoundPage } from './NotFoundPage';

export function DropPage() {
  const { addr } = useParams({ from: '/drops/$addr' });
  if (addressKind(addr) !== 'ta') return <NotFoundPage what="drop" />;
  return <Drop addr={addr} />;
}

function Drop({ addr }: { addr: string }) {
  const search = useSearch({ from: '/drops/$addr' });
  const { collection: c, isLoading, isError, error, refetch } = useNftCollection(addr);
  const imitation = useImitation(c);
  if (isError && error instanceof ApiError && error.status === 404)
    return <NotFoundPage what="drop" />;
  if (isError) return <ErrorState onRetry={() => void refetch()} className="m-6" />;
  if (isLoading || !c)
    return (
      <div className="nft-page max-w-[1100px] md:grid-cols-2">
        <Skeleton height={420} />
        <Skeleton height={420} />
      </div>
    );
  const name = cleanText(c.name, 64) || c.symbol;
  const about = cleanMultiline(c.description, 1000);
  return (
    <div className="nft-page max-w-[1100px] md:grid-cols-2">
      <div className="grid content-start gap-3 md:sticky md:top-[calc(var(--testnet-bar-h)+var(--topbar-h)+16px)]">
        <NftImage src={c.image} alt={name} loading="eager" className="nft-frame" />
        {!c.revealed && (
          <p className="m-0 flex flex-wrap items-center gap-2 text-13 text-bone-faint">
            <Badge tone="wait">Unrevealed</Badge> Items show a placeholder until the creator reveals
            the art.
          </p>
        )}
      </div>
      <div className="grid content-start gap-4">
        {search.deployed === 1 && (
          <div className="nft-glass grid justify-items-start gap-2 p-card">
            <span className="nft-stamp">
              <Check size={14} strokeWidth={2.25} aria-hidden />
              Launched
            </span>
            <p className="m-0 text-14 text-bone-dim">
              Your collection is on chain. Share the drop link:
            </p>
            <span className="flex max-w-full items-center gap-2 font-mono text-13 text-bone">
              <span className="truncate">
                {window.location.origin}/drops/{c.address}
              </span>
              <CopyButton
                value={`${window.location.origin}/drops/${c.address}`}
                label="Copy drop link"
              />
            </span>
          </div>
        )}
        <header className="grid gap-2">
          <Eyebrow>Drop · {cleanText(c.symbol, 10)}</Eyebrow>
          <h1 className="nft-title">{name}</h1>
          <span className="flex flex-wrap items-center gap-2 text-13 text-bone-faint">
            by <ProfileLink address={c.creator} name={c.creatorName} />
            {c.verified ? <Badge kind="VERIFIED" /> : <Badge tone="olive">Unverified</Badge>}
            <span>Royalty {formatBps(c.royaltyBps, 2)}</span>
            {!c.transferable && <Badge tone="khaki">Soulbound</Badge>}
          </span>
        </header>
        {imitation && (
          <p role="alert" className="nft-note nft-note--down m-0 text-14 text-bone">
            <strong>Possible imitation.</strong> Reads like the verified{' '}
            <a href={`/c/${imitation.address}`} className="text-chem">
              {cleanText(imitation.name, 64)}
            </a>
            . Check the address before you mint.
          </p>
        )}
        {about && <p className="m-0 whitespace-pre-line text-14 text-bone-dim">{about}</p>}
        <MintPanel c={c} />
        <LinkButton href={`/c/${c.address}`} variant="ghost">
          Collection and market
        </LinkButton>
      </div>
    </div>
  );
}
