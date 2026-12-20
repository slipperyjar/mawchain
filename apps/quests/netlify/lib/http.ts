/**
 * HTTP rules of the quests functions (02 §3.2): every answer is JSON with `cache-control: no-store`;
 * unsafe requests need a JSON content type and an `Origin` from the allowlist (CSRF, 02 §1.8);
 * errors use the 02 §1.5 shape plus `reason` and `retryAt`.
 */
import type { QuestDenyReason } from '@degen/types';

const BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
} as const;

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly reason: QuestDenyReason | null;
  readonly retryAt: number | null;
  constructor(
    status: number,
    code: string,
    message: string,
    reason: QuestDenyReason | null = null,
    retryAt: number | null = null,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

export const badRequest = (message: string, reason: QuestDenyReason | null = null) =>
  new HttpError(400, 'BAD_REQUEST', message, reason);
export const unauthorized = (message = 'Sign in first.') =>
  new HttpError(401, 'UNAUTHORIZED', message, 'NO_SESSION');
export const forbidden = (message: string, reason: QuestDenyReason | null = null) =>
  new HttpError(403, 'FORBIDDEN', message, reason);
export const notFound = (message = 'Not found.') => new HttpError(404, 'NOT_FOUND', message);
export const conflict = (message: string, reason: QuestDenyReason, retryAt: number | null = null) =>
  new HttpError(409, 'CONFLICT', message, reason, retryAt);
export const rateLimited = (message: string, retryAt: number) =>
  new HttpError(429, 'RATE_LIMITED', message, 'RATE_LIMITED', retryAt);
export const notConfigured = (what: string, missing: string[]) =>
  new HttpError(
    503,
    'INTERNAL',
    `${what} is not configured: set ${missing.join(', ')}.`,
    'NOT_CONFIGURED',
  );

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...headers } });
}

export function errorResponse(e: unknown, log: (msg: string) => void = console.error): Response {
  if (e instanceof HttpError) {
    const headers: Record<string, string> = {};
    if (e.status === 429 && e.retryAt)
      headers['retry-after'] = String(Math.max(1, Math.ceil((e.retryAt - Date.now()) / 1000)));
    return json(
      e.status,
      { error: { code: e.code, reason: e.reason, message: e.message, retryAt: e.retryAt } },
      headers,
    );
  }
  log(`quests: unhandled error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  return json(500, {
    error: {
      code: 'INTERNAL',
      reason: null,
      message: 'Something broke on our side.',
      retryAt: null,
    },
  });
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** CSRF (02 §6.5): JSON content type and an allowed Origin on every unsafe request. */
export function checkCsrf(req: Request, isAllowed: (origin: string) => boolean): void {
  if (SAFE.has(req.method)) return;
  const origin = req.headers.get('origin');
  if (!origin || !isAllowed(origin)) throw forbidden('Origin not allowed.');
  const type = (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'BAD_REQUEST', 'Send JSON.');
}

/** Reads a small JSON object body (empty body → {}). */
export async function readJson(req: Request, maxBytes = 4096): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > maxBytes) throw badRequest('Body too large.');
  if (!text.trim()) return {};
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw badRequest('Body is not JSON.');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw badRequest('Body must be an object.');
  return v as Record<string, unknown>;
}
