/**
 * Queue of dApp requests waiting for the user (P08 §3): connect, sign tx, sign doc, sign message.
 * Each request expires after 5 minutes (`REQUEST_EXPIRED`); the queue is in memory only.
 */
import { REQUEST_TIMEOUT_MS } from './constants.ts';
import { ProviderErrorCode, ProviderRpcError, randomId } from './provider/protocol.ts';

export interface Pending<P> {
  id: string;
  origin: string;
  createdAt: number;
  expiresAt: number;
  payload: P;
}

interface Entry<P> extends Pending<P> {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class RequestQueue<P> {
  private readonly entries = new Map<string, Entry<P>>();

  constructor(
    private readonly onChange: () => void,
    private readonly timeoutMs = REQUEST_TIMEOUT_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** Adds a request; the promise settles when the user answers or the request expires. */
  add(origin: string, payload: P): { id: string; promise: Promise<unknown> } {
    const id = randomId(8);
    const createdAt = this.now();
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<unknown>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const timer = setTimeout(() => {
      this.settle(id, () =>
        reject(
          new ProviderRpcError(
            ProviderErrorCode.REQUEST_EXPIRED,
            'The request expired after 5 minutes',
          ),
        ),
      );
    }, this.timeoutMs);
    this.entries.set(id, {
      id,
      origin,
      createdAt,
      expiresAt: createdAt + this.timeoutMs,
      payload,
      resolve,
      reject,
      timer,
    });
    this.onChange();
    return { id, promise };
  }

  get(id: string): Pending<P> | undefined {
    const e = this.entries.get(id);
    return e
      ? {
          id: e.id,
          origin: e.origin,
          createdAt: e.createdAt,
          expiresAt: e.expiresAt,
          payload: e.payload,
        }
      : undefined;
  }

  update(id: string, payload: P): void {
    const e = this.entries.get(id);
    if (e) {
      e.payload = payload;
      this.onChange();
    }
  }

  list(): Array<Pending<P>> {
    return [...this.entries.values()].map((e) => ({
      id: e.id,
      origin: e.origin,
      createdAt: e.createdAt,
      expiresAt: e.expiresAt,
      payload: e.payload,
    }));
  }

  get size(): number {
    return this.entries.size;
  }

  resolve(id: string, value: unknown): boolean {
    const e = this.entries.get(id);
    return this.settle(id, () => e?.resolve(value));
  }

  reject(id: string, error: unknown): boolean {
    const e = this.entries.get(id);
    return this.settle(id, () => e?.reject(error));
  }

  /** Rejects every request of an origin (site disconnected) or all of them. */
  rejectAll(error: unknown, origin?: string): void {
    for (const e of [...this.entries.values()]) {
      if (origin === undefined || e.origin === origin) this.reject(e.id, error);
    }
  }

  private settle(id: string, fn: () => void): boolean {
    const e = this.entries.get(id);
    if (!e) return false;
    clearTimeout(e.timer);
    this.entries.delete(id);
    fn();
    this.onChange();
    return true;
  }
}
