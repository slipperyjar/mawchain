/**
 * The signed-in person's X picture, fetched once through the SDK (`GET /api/me/avatar`) and shared
 * by the spot row and the share card: a data: URL for the <img> and the decoded image for the
 * canvas. `undefined` while it loads, `null` when there is none (no picture on X, or X stopped
 * serving it): both places then show the first letter of the handle.
 */
import { useEffect, useState } from 'react';
import { waitlistApi } from './api.ts';
import { dataUrlOf, decodePicture } from './card.ts';

export interface Picture {
  /** data: URL of the picture as X serves it */
  src: string;
  /** the same picture for the canvas: undefined while it decodes, null where it cannot */
  image: CanvasImageSource | null | undefined;
}

/** `has`: the Worker keeps a picture for this person (`WaitlistMe.avatar`); `who` re-fetches on change. */
export function usePicture(has: boolean, who: string): Picture | null | undefined {
  const [picture, setPicture] = useState<Picture | null | undefined>(has ? undefined : null);
  useEffect(() => {
    if (!has) {
      setPicture(null);
      return;
    }
    setPicture(undefined);
    const ctrl = new AbortController();
    let live = true;
    void (async () => {
      const blob = await waitlistApi()
        .avatar(ctrl.signal)
        .catch(() => null);
      const src = blob ? await dataUrlOf(blob) : null;
      if (!live) return;
      if (!blob || !src) {
        setPicture(null);
        return;
      }
      // the row shows the picture at once; the card waits for the decoded image
      setPicture({ src, image: undefined });
      const image = await decodePicture(blob);
      if (live) setPicture({ src, image });
    })();
    return () => {
      live = false;
      ctrl.abort();
    };
  }, [has, who]);
  return picture;
}
