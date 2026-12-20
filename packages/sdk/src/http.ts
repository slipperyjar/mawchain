/**
 * Small fetch wrapper shared by DegenClient (chain REST) and DegenApi (indexer): JSON in and out,
 * timeouts, abort signals, and retries with exponential backoff for idempotent requests on 5xx,
 * 429 (short Retry-After) and network errors. Works in browsers, workers, extensions and Node ≥ 22.
 */
import { TimeoutError } from './errors.ts';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  fetch?: FetchLike;
  /** Per-attempt timeout. Default 15 s. */
  timeoutMs?: number;
  /** Extra attempts for idempotent requests. Default 2 (3 attempts in total). */
  retries?: number;
  /** First backoff step; doubles each attempt, ±25 % jitter. Default 300 ms. */
  retryBaseMs?: number;
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  /** Overrides the idempotency rule (GET/PUT/DELETE retry by default, POST does not). */
  retry?: boolean;
}

export interface HttpResponse {
  status: number;
  headers: Headers;
  body: unknown;
}

const IDEMPOTENT = new Set(['GET', 'PUT', 'DELETE']);
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });

export function buildUrl(base: string, path: string, query?: RequestOptions['query']): string {
  let url = `${base}${path.startsWith('/') ? path : `/${path}`}`;
  if (query) {
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');
    if (qs) url += `${url.includes('?') ? '&' : '?'}${qs}`;
  }
  return url;
}

function linkSignals(
  timeoutMs: number,
  outer?: AbortSignal,
): { signal: AbortSignal; cancel: () => void; timedOut: () => boolean } {
  const ctrl = new AbortController();
  let timedOut = false;
  const t = setTimeout(() => {
    timedOut = true;
    ctrl.abort(new TimeoutError('TIMEOUT', `request timed out after ${timeoutMs} ms`));
  }, timeoutMs);
  const onAbort = () => ctrl.abort(outer?.reason);
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason);
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    cancel: () => {
      clearTimeout(t);
      outer?.removeEventListener('abort', onAbort);
    },
    timedOut: () => timedOut,
  };
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * True for an answer whose body is not JSON, such as the HTML fallback page of a misrouted deploy or
 * a captive portal. Clients refuse a 2xx answer like that instead of reading fields of a string.
 */
export const isNotJson = (res: HttpResponse): boolean => typeof res.body === 'string';

export const notJsonMessage = (path: string) =>
  `${path.split('?')[0]}: the server answered with something that is not JSON`;

/** Performs a JSON request. Non-2xx responses are returned (not thrown) for the caller to map. */
export async function request(
  base: string,
  path: string,
  opts: RequestOptions,
  http: HttpOptions,
): Promise<HttpResponse> {
  const method = opts.method ?? 'GET';
  const doFetch: FetchLike = http.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const retries = (opts.retry ?? IDEMPOTENT.has(method)) ? (http.retries ?? 2) : 0;
  const base0 = http.retryBaseMs ?? 300;
  const url = buildUrl(base, path, opts.query);
  const headers: Record<string, string> = { accept: 'application/json', ...http.headers };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';

  for (let attempt = 0; ; attempt++) {
    const link = linkSignals(http.timeoutMs ?? 15_000, opts.signal);
    try {
      const res = await doFetch(url, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: link.signal,
        ...(http.credentials ? { credentials: http.credentials } : {}),
      });
      const body = await readBody(res);
      const retryAfter = Number(res.headers.get('retry-after') ?? 'NaN');
      const retryable = res.status >= 500 || (res.status === 429 && retryAfter <= 5);
      if (retryable && attempt < retries) {
        link.cancel();
        const wait =
          res.status === 429
            ? retryAfter * 1000
            : base0 * 2 ** attempt * (0.75 + Math.random() / 2);
        await sleep(wait, opts.signal);
        continue;
      }
      return { status: res.status, headers: res.headers, body };
    } catch (e) {
      if (opts.signal?.aborted) throw opts.signal.reason ?? e;
      const err = link.timedOut()
        ? new TimeoutError('TIMEOUT', `${method} ${path} timed out`, { cause: e })
        : e;
      if (attempt >= retries) throw err;
      await sleep(base0 * 2 ** attempt * (0.75 + Math.random() / 2), opts.signal);
    } finally {
      link.cancel();
    }
  }
}
