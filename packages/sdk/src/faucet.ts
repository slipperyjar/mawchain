/**
 * DegenFaucet: client of the faucet service (02 §3.1, P09) — status, what the current session may
 * claim, claims and their progress `queued → sent → confirmed | failed`.
 *
 * The service lives on the faucet app's origin under `/api` (`https://faucet.{DOMAIN}/api`), so the
 * session cookie `degen_session` (02 §6) rides along with `credentials: 'include'`. The client only
 * sends the intent (address + captcha token): the amount is decided by the server.
 */
import { appUrl, getEnv, type DegenEnv } from '@degen/config';
import type {
  Address,
  FaucetClaim,
  FaucetDenyReason,
  FaucetEligibility,
  FaucetStatus,
} from '@degen/types';
import { DegenError, TimeoutError } from './errors.ts';
import {
  isNotJson,
  notJsonMessage,
  request,
  type FetchLike,
  type HttpOptions,
  type RequestOptions,
} from './http.ts';

export interface DegenFaucetOptions {
  /** Environment of the default base URL (`{faucet app URL}/api`). Default: the current env. */
  env?: DegenEnv;
  /** Overrides the base URL, e.g. `${location.origin}/api` when the app proxies the service. */
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retries?: number;
  /** Default 'include' (the session cookie). */
  credentials?: RequestCredentials;
}

const REASONS: ReadonlySet<string> = new Set<FaucetDenyReason>([
  'NO_SESSION',
  'SESSION_MISMATCH',
  'X_NOT_LINKED',
  'X_TOO_NEW',
  'COOLDOWN',
  'IP_LIMIT',
  'GLOBAL_LIMIT',
  'CAPTCHA_FAILED',
  'BAD_ADDRESS',
  'DRY',
  'PAUSED',
  'NOT_CONFIGURED',
]);

/**
 * A refused faucet request (02 §3.1): `status` is the HTTP status, `code` the 02 §1.5 code,
 * `reason` why a claim was refused (null for generic errors), `retryAt` when to try again (429).
 */
export class FaucetError extends DegenError {
  readonly status: number;
  readonly reason: FaucetDenyReason | null;
  readonly retryAt: number | null;
  constructor(
    status: number,
    code: string,
    message: string,
    reason: FaucetDenyReason | null = null,
    retryAt: number | null = null,
  ) {
    super(code, message);
    this.status = status;
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

export interface WaitForClaimOptions {
  /** Called with every new status (not with repeats). */
  onUpdate?: (claim: FaucetClaim) => void;
  signal?: AbortSignal;
  /** Poll interval. Default 1.5 s (a batch goes out every 3 s, blocks are ~1 s). */
  intervalMs?: number;
  /** Give up after this long. Default 3 min. */
  timeoutMs?: number;
}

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

export class DegenFaucet {
  readonly baseUrl: string;
  private readonly http: HttpOptions;

  constructor(opts: DegenFaucetOptions = {}) {
    const base =
      opts.baseUrl ?? `${appUrl('faucet', opts.env ?? getEnv()).replace(/\/+$/, '')}/api`;
    this.baseUrl = base.replace(/\/+$/, '');
    this.http = {
      fetch: opts.fetch,
      timeoutMs: opts.timeoutMs ?? 15_000,
      retries: opts.retries ?? 2,
      credentials: opts.credentials ?? 'include',
    };
  }

  private async call<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await request(this.baseUrl, path, opts, this.http);
    if (res.status >= 200 && res.status < 300) {
      if (isNotJson(res)) throw new FaucetError(502, 'BAD_RESPONSE', notJsonMessage(path));
      return res.body as T;
    }
    const e = (
      res.body as {
        error?: {
          code?: string;
          message?: string;
          reason?: string | null;
          retryAt?: number | null;
        };
      } | null
    )?.error;
    const reason = e?.reason && REASONS.has(e.reason) ? (e.reason as FaucetDenyReason) : null;
    throw new FaucetError(
      res.status,
      e?.code ?? (res.status >= 500 ? 'INTERNAL' : 'BAD_REQUEST'),
      e?.message ?? `faucet request failed with HTTP ${res.status}`,
      reason,
      typeof e?.retryAt === 'number' ? e.retryAt : null,
    );
  }

  /** Public state: balance (rounded), payout, limits, queue, captcha site key. */
  status(signal?: AbortSignal): Promise<FaucetStatus> {
    return this.call('/status', { signal });
  }

  /** What a claim of the current session would get, and every reason it would be refused. */
  me(signal?: AbortSignal): Promise<FaucetEligibility> {
    return this.call('/me', { signal });
  }

  /** Queues a claim. Never retried automatically (a POST), so a claim is not sent twice. */
  claim(req: { address: Address; turnstileToken: string }): Promise<FaucetClaim> {
    return this.call('/claim', { method: 'POST', body: req });
  }

  getClaim(id: string, signal?: AbortSignal): Promise<FaucetClaim> {
    return this.call(`/claim/${encodeURIComponent(id)}`, { signal });
  }

  /** Polls a claim until it is `confirmed` or `failed` (resolves with it in both cases). */
  async waitForClaim(id: string, opts: WaitForClaimOptions = {}): Promise<FaucetClaim> {
    const interval = opts.intervalMs ?? 1500;
    const deadline = Date.now() + (opts.timeoutMs ?? 180_000);
    let last: string | null = null;
    for (;;) {
      const claim = await this.getClaim(id, opts.signal);
      const key = `${claim.status}:${claim.txHash ?? ''}:${claim.height ?? ''}`;
      if (key !== last) {
        last = key;
        opts.onUpdate?.(claim);
      }
      if (claim.status === 'confirmed' || claim.status === 'failed') return claim;
      if (Date.now() + interval > deadline)
        throw new TimeoutError('TIMEOUT', `claim ${id} is still ${claim.status}`);
      await sleep(interval, opts.signal);
    }
  }
}
