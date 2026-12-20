/**
 * The share card on /waitlist/ (lib/card.ts): the picture itself, then Post on X, Copy image, Save
 * image and, where the device can share files, Share. Signed out it shows a preview with the spot
 * the next person would get. Without a 2D canvas (old browsers, tests) it falls back to the same
 * facts as text.
 */
import { BRAND } from '@degen/config';
import { Button, Skeleton, cn, toast } from '@degen/ui';
import { Copy, Download, ExternalLink, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { waitlistApi } from '../lib/api.ts';
import {
  CARD,
  cardFileName,
  decodePicture,
  postIntent,
  postText,
  renderCard,
  spotLabel,
  type RenderedCard,
} from '../lib/card.ts';

export interface ShareCardProps {
  handle: string;
  name: string;
  spot: number | null;
  /** the Worker has an X picture for this person (`WaitlistMe.avatar`) */
  avatar: boolean;
  sample?: boolean;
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

export function ShareCard({ handle, name, spot, avatar, sample = false }: ShareCardProps) {
  const [view, setView] = useState<View>({ kind: 'loading' });

  useEffect(() => {
    const ctrl = new AbortController();
    let live = true;
    void (async () => {
      let pic: CanvasImageSource | null = null;
      if (avatar && !sample) {
        const blob = await waitlistApi()
          .avatar(ctrl.signal)
          .catch(() => null);
        pic = blob ? await decodePicture(blob) : null;
      }
      const card = await renderCard({
        handle,
        name,
        spot,
        avatar: pic,
        host: window.location.host,
        sample,
      }).catch(() => null);
      if (live) setView(card ? { kind: 'ready', card } : { kind: 'text' });
    })();
    return () => {
      live = false;
      ctrl.abort();
    };
  }, [handle, name, spot, avatar, sample]);

  const alt = sample
    ? `Preview of a ${BRAND.name} waitlist card`
    : `${BRAND.name} waitlist card: @${handle}, ${spotLabel(spot)} in line`;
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
    <figure className={cn('wl-card', sample && 'wl-card--sample')}>
      <div className="wl-card__frame" style={{ aspectRatio: `${CARD.width} / ${CARD.height}` }}>
        {view.kind === 'loading' && <Skeleton className="wl-card__skeleton" />}
        {view.kind === 'ready' && (
          <img className="wl-card__img" src={view.card.dataUrl} alt={alt} draggable={false} />
        )}
        {view.kind === 'text' && (
          <div className="wl-card__text" role="img" aria-label={alt}>
            <span className="dg-mark">{sample ? 'Your spot in line' : 'Spot in line'}</span>
            <span className="wl-card__spot">{spotLabel(spot)}</span>
            <span className="dg-mono">@{handle}</span>
          </div>
        )}
      </div>
      {sample ? (
        <figcaption className="wl-note">
          Preview. Your card shows your X picture and your real spot after sign-in.
        </figcaption>
      ) : (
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
      )}
    </figure>
  );
}
