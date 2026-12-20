import { useEffect } from 'react';

const APP = 'Degen Screener';

/** Sets `document.title` for the page (untrusted parts must be cleaned by the caller). */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · ${APP}` : APP;
  }, [title]);
}
