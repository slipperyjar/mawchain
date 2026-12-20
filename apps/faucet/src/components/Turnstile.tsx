/**
 * Cloudflare Turnstile widget (explicit render). The token is single-use: the parent bumps
 * `resetKey` after every claim attempt to get a fresh one. UNVERIFIED against the live widget until
 * the first deploy with a real site key (Cloudflare's test keys work on localnet).
 */
import { useEffect, useRef, useState } from 'react';

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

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
    s.src = SCRIPT_SRC;
    s.async = true;
    s.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('captcha did not load'));
    s.onerror = () => {
      loading = null;
      reject(new Error('captcha did not load'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export interface TurnstileProps {
  siteKey: string;
  onToken: (token: string | null) => void;
  /** change to get a new token (tokens are single-use) */
  resetKey?: number;
}

export function Turnstile({ siteKey, onToken, resetKey = 0 }: TurnstileProps) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null);
  const cb = useRef(onToken);
  cb.current = onToken;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    loadTurnstile()
      .then((api) => {
        if (!live || !box.current) return;
        const id = api.render(box.current, {
          sitekey: siteKey,
          theme: 'dark',
          callback: (t: string) => cb.current(t),
          'expired-callback': () => cb.current(null),
          'error-callback': () => cb.current(null),
        });
        widget.current = { api, id };
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetKey === 0 || !widget.current) return;
    widget.current.api.reset(widget.current.id);
    cb.current(null);
  }, [resetKey]);

  return (
    <div>
      <div ref={box} data-testid="turnstile" className="min-h-[65px]" />
      {error && (
        <p className="pt-1 text-12 text-down" role="alert">
          The captcha could not load ({error}). Check your connection and reload.
        </p>
      )}
    </div>
  );
}
