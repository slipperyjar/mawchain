import { useEffect } from 'react';
import { BRAND } from '@degen/config';

const APP = `${BRAND.short} Screener`;

/** Sets `document.title` for the page (untrusted parts must be cleaned by the caller). */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · ${APP}` : APP;
  }, [title]);
}
