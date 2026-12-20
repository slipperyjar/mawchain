/**
 * Auto-lock of the trading session (P13 §1): after N minutes without a pointer or key event the
 * keys are dropped from memory. Checked against wall-clock time, so a background tab whose timers
 * the browser throttled still locks the moment it runs again.
 */
export const AUTOLOCK_CHOICES_MIN = [5, 15, 30, 60, 240] as const;
export const DEFAULT_AUTOLOCK_MIN = 15;

export interface AutoLockOptions {
  timeoutMs: number;
  onLock: () => void;
  now?: () => number;
  /** how often the idle time is checked; default 5 s */
  checkEveryMs?: number;
}

export class AutoLock {
  private last: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private timeoutMs: number;
  private readonly now: () => number;

  constructor(private readonly opts: AutoLockOptions) {
    this.now = opts.now ?? Date.now;
    this.timeoutMs = opts.timeoutMs;
    this.last = this.now();
  }

  /** Starts the idle clock from now. */
  start(): void {
    this.last = this.now();
    this.stop();
    this.timer = setInterval(() => this.check(), this.opts.checkEveryMs ?? 5_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  get running(): boolean {
    return this.timer !== null;
  }

  /** User activity: restarts the idle clock (unless it already ran out). */
  touch(): void {
    if (!this.running) return;
    if (this.check()) return;
    this.last = this.now();
  }

  setTimeoutMs(ms: number): void {
    this.timeoutMs = ms;
    this.check();
  }

  remainingMs(): number {
    return Math.max(0, this.last + this.timeoutMs - this.now());
  }

  /** Locks when the idle time ran out; returns whether it locked. */
  check(): boolean {
    if (!this.running) return false;
    if (this.now() - this.last < this.timeoutMs) return false;
    this.stop();
    this.opts.onLock();
    return true;
  }
}
