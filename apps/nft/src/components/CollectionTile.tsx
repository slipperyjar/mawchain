/**
 * A drop or a new collection on Explore (P15 §1): avatar, name, creator, mint progress, the
 * price of the live (or next) phase and a chain-synced timer. Text is untrusted: cleaned.
 */
import { DENOM } from '@degen/config';
import type { NftCollection } from '@degen/types';
import { Badge, cleanText, LiveDot, MonoValue } from '@degen/ui';
import { useChainClock } from '../hooks/useChainClock';
import { fmtDegen } from '../lib/money';
import { activePhaseIndex, dropState, nextPhase } from '../lib/phases';
import { MintProgress } from './MintProgress';
import { NftImage } from './NftImage';
import { ProfileLink } from './ProfileLink';
import { Timer } from './Timer';

export function CollectionTile({
  c,
  href,
}: {
  c: NftCollection;
  /** default: the drop page while minting is possible, else the collection */
  href?: string;
}) {
  const { now } = useChainClock();
  const state = dropState(c, now);
  const live = activePhaseIndex(c.phases, now);
  const phase = live !== null ? c.phases[live] : nextPhase(c.phases, now);
  const name = cleanText(c.name, 64) || c.symbol;
  const target =
    href ?? (state === 'live' || state === 'upcoming' ? `/drops/${c.address}` : `/c/${c.address}`);
  return (
    <article className="nft-card">
      <NftImage src={c.image} alt={name} />
      <div className="grid gap-2 p-3 md:p-card">
        <div className="flex items-center gap-2">
          <a
            href={target}
            className="min-w-0 flex-1 truncate text-16 font-semibold tracking-tight text-bone no-underline after:absolute after:inset-0 after:content-['']"
          >
            {name}
          </a>
          {c.verified && <Badge kind="VERIFIED" />}
        </div>
        <span className="truncate text-13 text-bone-faint">
          by <ProfileLink address={c.creator} name={c.creatorName} />
        </span>
        <MintProgress minted={c.minted} max={c.maxSupply} size="sm" />
        {phase && state !== 'sold-out' && (
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-13">
            <span className="min-w-0 truncate text-bone-dim">
              {cleanText(phase.name, 32)}{' '}
              <MonoValue className="text-bone">
                {BigInt(phase.price) === 0n ? 'Free' : `${fmtDegen(phase.price)} ${DENOM.display}`}
              </MonoValue>
            </span>
            {state === 'live' ? (
              phase.end !== null ? (
                <span className="text-bone-faint">
                  ends <Timer to={phase.end} className="text-bone-dim" />
                </span>
              ) : (
                <span className="nft-pill nft-pill--live">
                  <LiveDot status="live" size="sm" />
                  Live
                </span>
              )
            ) : (
              <span className="text-bone-faint">
                starts <Timer to={phase.start} className="text-chem" />
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
