/**
 * Cloudflare Turnstile in explicit render mode. The script loads only when the API returns a site
 * key and the visitor is signed out; the token goes to `POST /auth/x/start` and the Worker checks
 * it with siteverify. Allowed by the CSP in scripts/prerender.ts (script-src / frame-src).
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing'));
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error('turnstile failed to load'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export interface TurnstileHandle {
  /** a token is single-use: reset after every attempt */
  reset: () => void;
}

export interface TurnstileProps {
  siteKey: string;
  onToken: (token: string | null) => void;
  onError?: () => void;
}

export const Turnstile = forwardRef<TurnstileHandle, TurnstileProps>(function Turnstile(
  { siteKey, onToken, onError },
  ref,
) {
  const box = useRef<HTMLDivElement | null>(null);
  const widget = useRef<string | null>(null);
  const api = useRef<TurnstileApi | null>(null);
  const cb = useRef({ onToken, onError });
  cb.current = { onToken, onError };

  useImperativeHandle(ref, () => ({
    reset: () => {
      cb.current.onToken(null);
      if (api.current && widget.current) api.current.reset(widget.current);
    },
  }));

  useEffect(() => {
    let gone = false;
    loadTurnstile()
      .then((t) => {
        if (gone || !box.current) return;
        api.current = t;
        widget.current = t.render(box.current, {
          sitekey: siteKey,
          theme: 'dark',
          appearance: 'interaction-only',
          action: 'waitlist-signin',
          callback: (token: string) => cb.current.onToken(token),
          'expired-callback': () => cb.current.onToken(null),
          'error-callback': () => {
            cb.current.onToken(null);
            cb.current.onError?.();
          },
        });
      })
      .catch(() => cb.current.onError?.());
    return () => {
      gone = true;
      if (api.current && widget.current) api.current.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  return <div ref={box} className="wl-turnstile" />;
});
