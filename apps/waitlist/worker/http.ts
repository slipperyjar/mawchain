/**
 * HTTP helpers of the Worker API (02 §1.5, §3.3): JSON responses with `no-store`, the error shape
 * with `reason`/`retryAt`, CSRF (JSON content type + same Origin) and cookies.
 */
import type { WaitlistDenyReason } from '@degen/types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly reason: WaitlistDenyReason | null;
  readonly retryAt: number | null;
  constructor(
    status: number,
    code: string,
    message: string,
    reason: WaitlistDenyReason | null = null,
    retryAt: number | null = null,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

export const badRequest = (message: string, reason: WaitlistDenyReason | null = null) =>
  new ApiError(400, 'BAD_REQUEST', message, reason);
export const unauthorized = () =>
  new ApiError(401, 'UNAUTHORIZED', 'Sign in with X first.', 'NO_SESSION');
export const forbidden = (message: string, reason: WaitlistDenyReason | null = null) =>
  new ApiError(403, 'FORBIDDEN', message, reason);
export const notFound = (message = 'Not found.', reason: WaitlistDenyReason | null = null) =>
  new ApiError(404, 'NOT_FOUND', message, reason);
export const rateLimited = (retryAt: number) =>
  new ApiError(429, 'RATE_LIMITED', 'Too many requests. Slow down.', 'RATE_LIMITED', retryAt);
export const upstream = (message: string) => new ApiError(502, 'INTERNAL', message);
export const notConfigured = (missing: string[]) =>
  new ApiError(
    503,
    'INTERNAL',
    `The waitlist is not configured: missing ${missing.join(', ')}.`,
    'NOT_CONFIGURED',
  );
export const closed = () =>
  new ApiError(503, 'INTERNAL', 'Sign-ups are paused. Check back soon.', 'CLOSED');

const BASE_HEADERS: Record<string, string> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

export function json(
  body: unknown,
  init: { status?: number; headers?: Record<string, string>; cookies?: string[] } = {},
): Response {
  const headers = new Headers({
    ...BASE_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    ...init.headers,
  });
  for (const c of init.cookies ?? []) headers.append('set-cookie', c);
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

export function noContent(cookies: string[] = []): Response {
  const headers = new Headers(BASE_HEADERS);
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 204, headers });
}

export function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ ...BASE_HEADERS, location });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
}

export function errorResponse(e: ApiError): Response {
  const headers: Record<string, string> = {};
  if (e.status === 429 && e.retryAt !== null) {
    headers['retry-after'] = String(Math.max(1, Math.ceil((e.retryAt - Date.now()) / 1000)));
  }
  return json(
    { error: { code: e.code, message: e.message, reason: e.reason, retryAt: e.retryAt } },
    { status: e.status, headers },
  );
}

/** Unsafe requests: a JSON body and an Origin equal to the site's (CSRF, 02 §3.3). */
export async function readJson(req: Request, siteOrigin: string): Promise<Record<string, unknown>> {
  const origin = req.headers.get('origin');
  if (origin !== siteOrigin) throw forbidden('Origin not allowed.');
  const type = (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') {
    throw new ApiError(415, 'BAD_REQUEST', 'Send a JSON body (content-type: application/json).');
  }
  const text = await req.text();
  if (text.length > 4096) throw badRequest('Body too large.');
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw badRequest('Malformed JSON body.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw badRequest('The body must be a JSON object.');
  }
  return body as Record<string, unknown>;
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || null;
  }
  return null;
}

export function cookie(
  name: string,
  value: string,
  opts: { maxAgeSec: number; path?: string; secure: boolean },
): string {
  const parts = [
    `${name}=${value}`,
    `Path=${opts.path ?? '/'}`,
    `Max-Age=${opts.maxAgeSec}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}
