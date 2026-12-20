/**
 * DegenSocket: client of the indexer WebSocket (02 §4).
 *
 * - one server subscription per channel, shared by any number of handlers (ref-counted);
 * - automatic reconnect (exponential backoff up to WS_LIMITS.reconnectMaxBackoffMs) that
 *   re-subscribes every channel;
 * - `seq` is tracked per channel: a jump calls `onGap({ch, from, to})` so the caller can refetch
 *   the missing range over REST (also across reconnects);
 * - optional delivery batching (`batchMs`): messages are flushed together, in order, so a React
 *   tree re-renders once per batch instead of once per trade;
 * - client pings every 20 s and treats 45 s of silence as a dead connection.
 */
import type { DegenEnv } from '@degen/config';
import {
  WS_LIMITS,
  type WsChannel,
  type WsClientMessage,
  type WsData,
  type WsDataMessage,
  type WsServerMessage,
} from '@degen/types';
import { resolveNetwork, type Network } from './config.ts';
import { DegenError } from './errors.ts';
import type { TxWatcher } from './tx.ts';

export type SocketStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface GapInfo {
  ch: WsChannel;
  /** first missing seq */
  from: number;
  /** last missing seq */
  to: number;
  /** the server's sequence restarted (seq went backwards after a reconnect): refetch everything */
  reset: boolean;
}

interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}
export type WebSocketCtor = new (url: string) => WebSocketLike;

export interface DegenSocketOptions {
  network?: Network | DegenEnv;
  /** Overrides network.apiWs. */
  url?: string;
  /** WebSocket implementation (default: globalThis.WebSocket; Node 22 has one). */
  WebSocket?: WebSocketCtor;
  /** Batch window for delivery; 0 delivers each message immediately. Default 0. */
  batchMs?: number;
  /** Close the connection this long after the last unsubscribe. Default 10 s. */
  lingerMs?: number;
  onError?: (err: { code: string; message: string }) => void;
}

export interface SubscribeOptions {
  onGap?: (gap: GapInfo) => void;
}

type AnyHandler = (data: unknown, meta: { seq: number; ts: number }) => void;
interface ChannelState {
  handlers: Set<{ fn: AnyHandler; onGap?: (gap: GapInfo) => void }>;
  lastSeq: number | null;
  /** first message after a (re)connect: a backwards seq means the server restarted */
  resync: boolean;
}

const OPEN = 1;
const PING_MS = WS_LIMITS.serverPingMs;
const IDLE_MS = WS_LIMITS.idleCloseMs;

export class DegenSocket implements TxWatcher {
  readonly url: string;
  private readonly Ctor: WebSocketCtor | undefined;
  private readonly batchMs: number;
  private readonly lingerMs: number;
  private readonly onError?: DegenSocketOptions['onError'];
  private ws: WebSocketLike | null = null;
  private readonly channels = new Map<WsChannel, ChannelState>();
  private statusValue: SocketStatus = 'idle';
  private readonly statusListeners = new Set<(s: SocketStatus) => void>();
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lingerTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMessageAt = 0;
  private queue: WsDataMessage[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private closedByUser = false;

  constructor(opts: DegenSocketOptions = {}) {
    this.url = opts.url ?? resolveNetwork(opts.network).apiWs;
    this.Ctor = opts.WebSocket ?? (globalThis as { WebSocket?: WebSocketCtor }).WebSocket;
    this.batchMs = opts.batchMs ?? 0;
    this.lingerMs = opts.lingerMs ?? 10_000;
    this.onError = opts.onError;
  }

  get status(): SocketStatus {
    return this.statusValue;
  }

  /** Number of channels with at least one handler. */
  get size(): number {
    return this.channels.size;
  }

  onStatus(cb: (s: SocketStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  /** Subscribes a handler to a channel; returns the unsubscribe function. */
  subscribe<C extends WsChannel>(
    ch: C,
    handler: (data: WsData<C>, meta: { seq: number; ts: number }) => void,
    opts: SubscribeOptions = {},
  ): () => void {
    let state = this.channels.get(ch);
    if (!state) {
      if (this.channels.size >= WS_LIMITS.maxSubscriptions) {
        throw new DegenError(
          'TOO_MANY_SUBS',
          `at most ${WS_LIMITS.maxSubscriptions} channels per connection`,
        );
      }
      state = { handlers: new Set(), lastSeq: null, resync: false };
      this.channels.set(ch, state);
      this.send({ op: 'sub', ch });
    }
    const entry = { fn: handler as AnyHandler, onGap: opts.onGap };
    state.handlers.add(entry);
    this.cancelLinger();
    this.ensureConnected();
    return () => {
      const s = this.channels.get(ch);
      if (!s || !s.handlers.delete(entry) || s.handlers.size > 0) return;
      this.channels.delete(ch);
      this.send({ op: 'unsub', ch });
      if (this.channels.size === 0) this.scheduleLinger();
    };
  }

  /** TxWatcher: resolves on `tx:{hash}`; null when the socket cannot help (closed, timeout). */
  waitTx(
    hash: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ height: number; code: number } | null> {
    if (!this.Ctor || this.closedByUser) return Promise.resolve(null);
    return new Promise((resolve) => {
      let done = false;
      const finish = (v: { height: number; code: number } | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        unsub();
        signal?.removeEventListener('abort', onAbort);
        resolve(v);
      };
      const onAbort = () => finish(null);
      const unsub = this.subscribe(`tx:${hash.toUpperCase()}`, (d) =>
        finish({ height: d.height, code: d.code }),
      );
      const timer = setTimeout(() => finish(null), timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Closes for good (no reconnect). */
  close(): void {
    this.closedByUser = true;
    this.clearTimers();
    this.channels.clear();
    this.ws?.close(1000, 'client closed');
    this.ws = null;
    this.setStatus('closed');
  }

  // ---------------------------------------------------------------- internals

  private setStatus(s: SocketStatus): void {
    if (this.statusValue === s) return;
    this.statusValue = s;
    for (const cb of this.statusListeners) cb(s);
  }

  private send(msg: WsClientMessage): void {
    if (this.ws && this.ws.readyState === OPEN) this.ws.send(JSON.stringify(msg));
  }

  private ensureConnected(): void {
    if (this.closedByUser || this.ws || this.reconnectTimer) return;
    if (!this.Ctor)
      throw new DegenError('NO_WEBSOCKET', 'no WebSocket implementation; pass options.WebSocket');
    this.connect();
  }

  private connect(): void {
    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');
    const Ctor = this.Ctor;
    if (!Ctor)
      throw new DegenError('NO_WEBSOCKET', 'no WebSocket implementation; pass options.WebSocket');
    const ws = new Ctor(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.lastMessageAt = Date.now();
      this.setStatus('open');
      for (const [ch, state] of this.channels) {
        state.resync = true;
        ws.send(JSON.stringify({ op: 'sub', ch } satisfies WsClientMessage));
      }
      this.startPing();
    };
    ws.onmessage = (ev) => {
      this.lastMessageAt = Date.now();
      this.handle(ev.data);
    };
    ws.onerror = () => {
      // onclose follows and schedules the reconnect.
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPing();
      if (this.closedByUser) return;
      if (this.channels.size === 0) {
        this.setStatus('idle');
        return;
      }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    this.setStatus('reconnecting');
    const base = Math.min(WS_LIMITS.reconnectMaxBackoffMs, 500 * 2 ** this.attempt);
    const delay = Math.round(base * (0.75 + Math.random() / 2));
    this.attempt++;
    this.reconnectTimer = setTimeout(
      () => {
        this.reconnectTimer = null;
        if (!this.closedByUser && this.channels.size > 0) this.connect();
      },
      Math.min(delay, WS_LIMITS.reconnectMaxBackoffMs),
    );
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (Date.now() - this.lastMessageAt > IDLE_MS) {
        // Silent for too long: treat as dead and reconnect.
        this.ws?.close(4000, 'idle');
        return;
      }
      this.send({ op: 'ping' });
    }, PING_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private scheduleLinger(): void {
    this.cancelLinger();
    this.lingerTimer = setTimeout(() => {
      this.lingerTimer = null;
      if (this.channels.size === 0 && this.ws) {
        const ws = this.ws;
        this.ws = null;
        this.stopPing();
        ws.close(1000, 'no subscriptions');
        this.setStatus('idle');
      }
    }, this.lingerMs);
  }

  private cancelLinger(): void {
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    this.lingerTimer = null;
  }

  private clearTimers(): void {
    this.stopPing();
    this.cancelLinger();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.reconnectTimer = null;
    this.flushTimer = null;
  }

  private handle(raw: unknown): void {
    let msg: WsServerMessage;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : String(raw)) as WsServerMessage;
    } catch {
      return;
    }
    if ('op' in msg) {
      if (msg.op === 'error') this.onError?.({ code: msg.code, message: msg.message });
      return;
    }
    if (!msg || typeof msg.ch !== 'string' || typeof msg.seq !== 'number') return;
    if (this.batchMs <= 0) {
      this.deliver(msg);
      return;
    }
    this.queue.push(msg);
    this.flushTimer ??= setTimeout(() => this.flush(), this.batchMs);
  }

  private flush(): void {
    this.flushTimer = null;
    const batch = this.queue;
    this.queue = [];
    for (const m of batch) this.deliver(m);
  }

  private deliver(msg: WsDataMessage): void {
    const state = this.channels.get(msg.ch);
    if (!state) return;
    const resync = state.resync;
    state.resync = false;
    if (state.lastSeq !== null) {
      if (msg.seq <= state.lastSeq) {
        if (!resync) return; // duplicate
        const gap = { ch: msg.ch, from: 0, to: msg.seq - 1, reset: true };
        for (const h of state.handlers) h.onGap?.(gap);
      } else if (msg.seq > state.lastSeq + 1) {
        const gap = { ch: msg.ch, from: state.lastSeq + 1, to: msg.seq - 1, reset: false };
        for (const h of state.handlers) h.onGap?.(gap);
      }
    }
    state.lastSeq = msg.seq;
    for (const h of [...state.handlers]) h.fn(msg.data, { seq: msg.seq, ts: msg.ts });
  }
}
