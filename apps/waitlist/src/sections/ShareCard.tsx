/**
 * The share card on /waitlist/ (lib/card.ts): the picture itself, then Post on X, Copy image, Save
 * image and, where the device can share files, Share. Shown once signed in; it is redrawn in the
 * look of the site when the look switches. Without a 2D canvas
 * (old browsers, tests) it falls back to the same facts as text.
 */
import { BRAND } from '@degen/config';
import { Button, Skeleton, toast } from '@degen/ui';
import { Copy, Download, ExternalLink, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  CARD,
  cardFileName,
  postIntent,
  postText,
  renderCard,
  spotLabel,
  type RenderedCard,
} from '../lib/card.ts';
import { useLook } from '../lib/look.ts';

export interface ShareCardProps {
  handle: string;
  name: string;
  spot: number | null;
  /** the X picture (lib/usePicture.ts): undefined while it loads, null for none */
  picture: CanvasImageSource | null | undefined;
}

type View = { kind: 'loading' } | { kind: 'ready'; card: RenderedCard } | { kind: 'text' };

const canCopyImage = () =>
  typeof navigator !== 'undefined' &&
  typeof navigator.clipboard?.write === 'function' &&
  typeof ClipboardItem !== 'undefined';

function shareableFile(card: RenderedCard, spot: number | null): File | null {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return null;
  const file = new File([card.blob], cardFileName(spot), { type: 'image/png' });
  try {
    return navigator.canShare({ files: [file] }) ? file : null;
  } catch {
    return null;
  }
}

export function ShareCard({ handle, name, spot, picture }: ShareCardProps) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const look = useLook();

  useEffect(() => {
    if (picture === undefined) {
      setView({ kind: 'loading' });
      return;
    }
    let live = true;
    void (async () => {
      const card = await renderCard({
        handle,
        name,
        spot,
        avatar: picture,
        host: window.location.host,
        look,
      }).catch(() => null);
      if (live) setView(card ? { kind: 'ready', card } : { kind: 'text' });
    })();
    return () => {
      live = false;
    };
  }, [handle, name, spot, picture, look]);

  const alt = `${BRAND.name} waitlist card: @${handle}, ${spotLabel(spot)} in line`;
  const waitlistUrl = `${window.location.origin}/waitlist/`;

  const copy = async (card: RenderedCard) => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': card.blob })]);
      toast.success('Card copied', { description: 'Paste it into your post on X.' });
    } catch {
      toast.error('Could not copy the card', { description: 'Save it instead, then attach it.' });
    }
  };

  const share = async (card: RenderedCard) => {
    const file = shareableFile(card, spot);
    if (!file) return;
    try {
      await navigator.share({ files: [file], text: `${postText(spot)} ${waitlistUrl}` });
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError')) {
        toast.error('Could not open the share sheet', { description: 'Save the card instead.' });
      }
    }
  };

  return (
    <figure className="wl-card">
      <div className="wl-card__frame" style={{ aspectRatio: `${CARD.width} / ${CARD.height}` }}>
        {view.kind === 'loading' && <Skeleton className="wl-card__skeleton" />}
        {view.kind === 'ready' && (
          <img className="wl-card__img" src={view.card.dataUrl} alt={alt} draggable={false} />
        )}
        {view.kind === 'text' && (
          <div className="wl-card__text" role="img" aria-label={alt}>
            <span className="dg-mark">Spot in line</span>
            <span className="wl-card__spot">{spotLabel(spot)}</span>
            <span className="dg-mono">@{handle}</span>
          </div>
        )}
      </div>
      <figcaption className="wl-card__actions">
        <a
          className="dg-btn dg-btn--primary dg-btn--md dg-btn--filled"
          href={postIntent(spot, waitlistUrl)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span className="dg-btn__content">
            <span className="dg-btn__label">Post on X</span>
            <span className="dg-btn__icon">
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
            </span>
          </span>
        </a>
        {view.kind === 'ready' && canCopyImage() && (
          <Button
            size="md"
            icon={<Copy size={14} strokeWidth={1.75} aria-hidden />}
            onClick={() => void copy(view.card)}
          >
            Copy image
          </Button>
        )}
        {view.kind === 'ready' && (
          <a
            className="dg-btn dg-btn--secondary dg-btn--md"
            href={view.card.dataUrl}
            download={cardFileName(spot)}
          >
            <span className="dg-btn__content">
              <span className="dg-btn__icon">
                <Download size={14} strokeWidth={1.75} aria-hidden />
              </span>
              <span className="dg-btn__label">Save image</span>
            </span>
          </a>
        )}
        {view.kind === 'ready' && shareableFile(view.card, spot) && (
          <Button
            size="md"
            variant="ghost"
            icon={<Share2 size={14} strokeWidth={1.75} aria-hidden />}
            onClick={() => void share(view.card)}
          >
            Share
          </Button>
        )}
        <p className="wl-note wl-card__hint">
          X does not attach pictures from a link: copy or save the card, then add it to your post.
        </p>
      </figcaption>
    </figure>
  );
}
