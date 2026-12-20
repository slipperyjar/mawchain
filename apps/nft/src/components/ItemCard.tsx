/**
 * An item card (P15 §6): art, the item number `#12`, the rarity pill `Rank 12 / 1000`, the
 * listing price (or the last sale and the best offer) and the cart toggle. The whole card links
 * to the item; the cart button sits above the link. Names are untrusted: cleaned, text only.
 */
import { DENOM } from '@degen/config';
import type { NftItem } from '@degen/types';
import { Button, cleanText, cn, MonoValue } from '@degen/ui';
import { Check, Plus } from 'lucide-react';
import { toCartLine } from '../lib/cart';
import { fmtDegen } from '../lib/money';
import { useCart } from '../state/cart';
import { itemLabel, NftImage } from './NftImage';

export interface ItemCardProps {
  item: NftItem;
  collection: { name: string; royaltyBps: number; revealed: boolean; minted: number };
  me: string | null;
  size?: 'm' | 'l';
}

export function RankPlate({ rank, of }: { rank: number | null; of: number }) {
  if (rank === null) return null;
  return (
    <span className="nft-pill" title="Rarity rank by trait scarcity (1 = rarest)">
      Rank {rank} / {of}
    </span>
  );
}

export function ItemCard({ item, collection, me, size = 'm' }: ItemCardProps) {
  const inCart = useCart((s) => s.lines.some((l) => l.listingId === item.listing?.id));
  const toggle = useCart((s) => s.toggle);
  const name = cleanText(item.name, 64) || itemLabel(item.id);
  const mine = !!me && (item.owner === me || item.listing?.seller === me);
  const line = toCartLine(item, collection);
  const href = `/c/${item.collection}/${item.id}`;
  return (
    <article className="nft-card" data-selected={inCart} aria-label={name}>
      <NftImage src={item.image} id={item.id} alt={name} unrevealed={!collection.revealed} />
      <div className={cn('grid gap-1.5', size === 'l' ? 'p-card' : 'p-3')}>
        <div className="flex items-center justify-between gap-2">
          <span className="nft-pill">{itemLabel(item.id)}</span>
          <RankPlate rank={item.rarityRank} of={collection.minted} />
        </div>
        <a
          href={href}
          className="truncate font-semibold tracking-tight text-bone no-underline after:absolute after:inset-0 after:content-['']"
        >
          {name}
        </a>
        <div className="flex min-h-8 items-center justify-between gap-2">
          {item.listing ? (
            <MonoValue className="text-16 text-bone">
              {fmtDegen(item.listing.price)}{' '}
              <span className="text-12 text-bone-faint">{DENOM.display}</span>
            </MonoValue>
          ) : (
            <span className="text-13 text-bone-faint">
              {item.lastSale ? (
                <>
                  Last <span className="font-mono">{fmtDegen(item.lastSale)}</span>
                </>
              ) : (
                'Not listed'
              )}
            </span>
          )}
          {line && !mine && (
            <Button
              size="sm"
              variant={inCart ? 'primary' : 'secondary'}
              className="relative z-10"
              aria-pressed={inCart}
              aria-label={inCart ? `Remove ${name} from cart` : `Add ${name} to cart`}
              onClick={() => toggle(line)}
              icon={inCart ? <Check size={14} /> : <Plus size={14} />}
            >
              {inCart ? 'In cart' : 'Cart'}
            </Button>
          )}
          {mine && item.listing && <span className="nft-pill">Your listing</span>}
        </div>
        {item.bestOffer && (
          <span className="text-12 text-bone-faint">
            Best offer <span className="font-mono">{fmtDegen(item.bestOffer.pricePerItem)}</span>
          </span>
        )}
      </div>
    </article>
  );
}
