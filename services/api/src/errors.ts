/** API errors (02 §1.5): HTTP status + `{"error":{"code","message"}}`. */
export type ErrorCode =
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'CONFLICT'
  | 'INTERNAL';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    /** Seconds for `retry-after` (429). */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export const badRequest = (m: string) => new ApiError(400, 'BAD_REQUEST', m);
export const unauthorized = (m = 'sign in first') => new ApiError(401, 'UNAUTHORIZED', m);
export const forbidden = (m: string) => new ApiError(403, 'FORBIDDEN', m);
export const notFound = (m: string) => new ApiError(404, 'NOT_FOUND', m);
export const conflict = (m: string) => new ApiError(409, 'CONFLICT', m);
export const rateLimited = (m: string, retryAfter = 1) =>
  new ApiError(429, 'RATE_LIMITED', m, retryAfter);
/** A feature whose env is missing: the message names the variables (names only). */
export const notConfigured = (feature: string, vars: string[]) =>
  new ApiError(
    503,
    'INTERNAL',
    `${feature} is not configured on this server (missing ${vars.join(', ')})`,
  );
