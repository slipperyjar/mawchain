/**
 * Plain `<a href>` links inside this app (the shared chrome, tab bar, OpenIn, cards) navigate
 * through the router instead of reloading the page. External links, new-tab clicks, downloads and
 * links with a target are left to the browser.
 */
import type { AnyRouter } from '@tanstack/react-router';
import { useEffect } from 'react';

export function shouldIntercept(
  e: Pick<
    MouseEvent,
    'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented'
  >,
  a: HTMLAnchorElement,
  origin: string,
): boolean {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return false;
  }
  if (a.target && a.target !== '_self') return false;
  if (a.hasAttribute('download') || a.dataset.reload !== undefined) return false;
  if ((a.getAttribute('href') ?? '').startsWith('#')) return false;
  try {
    return new URL(a.href, origin).origin === origin;
  } catch {
    return false;
  }
}

export function useLinkInterceptor(router: AnyRouter): void {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!(a instanceof HTMLAnchorElement)) return;
      if (!shouldIntercept(e, a, window.location.origin)) return;
      const url = new URL(a.href);
      e.preventDefault();
      void router.navigate({ href: url.pathname + url.search + url.hash });
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [router]);
}
