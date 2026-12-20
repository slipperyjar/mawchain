/**
 * CometBFT RPC client: HTTP GET endpoints (status, block, block_results, genesis) with timeouts and
 * retries, plus a WebSocket subscription to NewBlock that only wakes the ingester (the block itself
 * is always read over HTTP, so a dropped WS never loses data).
 */
import { WebSocket } from 'ws';
import type { Logger } from '@degen/service-shared';

export interface RpcEvent {
  type: string;
  attributes: Array<{ key: string; value: string; index?: boolean }>;
}

export interface RpcTxResult {
  code: number;
  codespace?: string;
  log: string;
  gas_wanted: string;
  gas_used: string;
  events: RpcEvent[] | null;
}

export interface RpcBlock {
  block_id: { hash: string };
  block: {
    header: { height: string; time: string; proposer_address: string; chain_id: string };
    data: { txs: string[] | null };
    last_commit: {
      height: string;
      signatures: Array<{ block_id_flag: number; validator_address: string }>;
    } | null;
  };
}

export interface RpcBlockResults {
  height: string;
  txs_results: RpcTxResult[] | null;
  finalize_block_events: RpcEvent[] | null;
}

export interface RpcStatus {
  node_info: { network: string };
  sync_info: { latest_block_height: string; earliest_block_height: string; catching_up: boolean };
}

export class RpcError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class CometRpc {
  constructor(
    private readonly baseUrl: string,
    private readonly opts: { timeoutMs?: number; retries?: number } = {},
  ) {}

  async call<T>(method: string, params: Record<string, string | number> = {}): Promise<T> {
    const qs = Object.entries(params)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join('&');
    const url = `${this.baseUrl}/${method}${qs ? `?${qs}` : ''}`;
    const retries = this.opts.retries ?? 5;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 15_000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        const body = (await res.json()) as {
          result?: T;
          error?: { message?: string; data?: string };
        };
        if (body.error) {
          const msg = `${body.error.message ?? 'rpc error'}: ${body.error.data ?? ''}`;
          // "height N must be less than or equal to the current blockchain height": not there yet.
          throw new RpcError(msg, res.status);
        }
        if (!res.ok || body.result === undefined)
          throw new RpcError(`HTTP ${res.status} from ${method}`, res.status);
        return body.result;
      } catch (e) {
        lastErr = e;
        if (attempt < retries) await sleep(Math.min(5_000, 200 * 2 ** attempt));
      } finally {
        clearTimeout(t);
      }
    }
    throw lastErr instanceof Error ? lastErr : new RpcError(String(lastErr));
  }

  status(): Promise<RpcStatus> {
    return this.call('status');
  }
  block(height: number): Promise<RpcBlock> {
    return this.call('block', { height });
  }
  blockResults(height: number): Promise<RpcBlockResults> {
    return this.call('block_results', { height });
  }

  /** Whole genesis; big genesis files come in chunks (`genesis_chunked`). */
  async genesis(): Promise<Record<string, unknown>> {
    try {
      const r = await this.call<{ genesis: Record<string, unknown> }>('genesis');
      return r.genesis;
    } catch (e) {
      if (!(e instanceof RpcError) || !/genesis_chunked|too large/i.test(e.message)) throw e;
    }
    const first = await this.call<{ total: string; data: string }>('genesis_chunked', { chunk: 0 });
    const total = Number(first.total);
    const parts = [Buffer.from(first.data, 'base64')];
    for (let i = 1; i < total; i++) {
      const c = await this.call<{ data: string }>('genesis_chunked', { chunk: i });
      parts.push(Buffer.from(c.data, 'base64'));
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as Record<string, unknown>;
  }
}

/** NewBlock subscription: calls `onHeight` for every new block; reconnects with backoff. */
export class NewBlockSubscription {
  private ws: WebSocket | null = null;
  private closed = false;
  private backoff = 500;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly url: string,
    private readonly onHeight: (height: number) => void,
    private readonly log: Logger,
  ) {}

  start(): void {
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    const ws = new WebSocket(this.url, { handshakeTimeout: 10_000 });
    this.ws = ws;
    let alive = true;
    const ping = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, 15_000);
    ws.on('pong', () => {
      alive = true;
    });
    ws.on('open', () => {
      this.backoff = 500;
      ws.send(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'subscribe',
          params: { query: "tm.event='NewBlock'" },
        }),
      );
      this.log.info({ url: this.url }, 'subscribed to NewBlock');
    });
    ws.on('message', (raw) => {
      alive = true;
      try {
        const msg = JSON.parse(String(raw)) as {
          result?: { data?: { value?: { block?: { header?: { height?: string } } } } };
        };
        const h = msg.result?.data?.value?.block?.header?.height;
        if (h) this.onHeight(Number(h));
      } catch {
        /* ignore malformed frames */
      }
    });
    const retry = () => {
      clearInterval(ping);
      if (this.closed) return;
      this.timer = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(10_000, this.backoff * 2);
    };
    ws.on('close', retry);
    ws.on('error', (e) => {
      this.log.warn({ err: e.message }, 'NewBlock websocket error');
    });
  }

  stop(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.terminate();
  }
}
