/**
 * NFT art (P15 §5): only https images (plus loopback http on the localnet) are loaded, never
 * `data:` or SVG; a broken or unsafe image falls back to fluted glass with the item number.
 * Before the reveal every item shows the placeholder art with an `Unrevealed` badge.
 */
import { getEnv } from '@degen/config';
import { Badge, cn } from '@degen/ui';
import { useState } from 'react';
import { safeImageUrl } from '../lib/images';

/** `#12`: how an item is named when its metadata has no name. */
export const itemLabel = (id: string | number) => `#${String(id)}`;

export interface NftImageProps {
  src: string | null | undefined;
  /** item id for the fallback (null for a collection avatar) */
  id?: string | null;
  alt: string;
  unrevealed?: boolean;
  className?: string;
  /** square by default */
  ratio?: 'square' | 'banner';
  loading?: 'lazy' | 'eager';
}

export function NftImage({
  src,
  id,
  alt,
  unrevealed,
  className,
  ratio = 'square',
  loading = 'lazy',
}: NftImageProps) {
  const url = safeImageUrl(src, getEnv());
  const [failed, setFailed] = useState<string | null>(null);
  const show = url && failed !== url;
  return (
    <div
      className={cn(
        'relative overflow-hidden bg-mud-900',
        ratio === 'square' ? 'aspect-square' : 'aspect-[4/1]',
        className,
      )}
    >
      {show ? (
        <img
          src={url}
          alt={alt}
          loading={loading}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(url)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <div
          className="crosses absolute inset-0 grid place-items-center"
          aria-label={alt}
          role="img"
        >
          <span className="nft-pill">{id ? itemLabel(id) : 'No image'}</span>
        </div>
      )}
      {unrevealed && (
        <Badge
          tone="wait"
          className="absolute left-2 top-2"
          title="Art is revealed by the creator later"
        >
          Unrevealed
        </Badge>
      )}
    </div>
  );
}
