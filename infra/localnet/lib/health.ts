import { connect } from 'node:net';
import postgres from 'postgres';

export interface CheckResult {
  ok: boolean;
  detail: string;
}

export type Check = () => Promise<CheckResult>;

const HTTP_TIMEOUT_MS = 2_000;

async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

function describeError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: { code?: string } }).cause;
    return cause?.code ? `${err.message} (${cause.code})` : err.message;
  }
  return String(err);
}

/** CometBFT RPC `GET /status`: the node answers and serves the expected chain ID. */
export async function checkRpc(rpcUrl: string, chainId: string): Promise<CheckResult> {
  try {
    const { status, body } = await getJson(`${rpcUrl}/status`);
    if (status !== 200) return { ok: false, detail: `HTTP ${status}` };
    const result = (
      body as {
        result?: { node_info?: { network?: string }; sync_info?: { latest_block_height?: string } };
      }
    ).result;
    const network = result?.node_info?.network;
    if (network !== chainId)
      return { ok: false, detail: `network "${String(network)}", expected "${chainId}"` };
    return { ok: true, detail: `height ${result?.sync_info?.latest_block_height ?? '?'}` };
  } catch (err) {
    return { ok: false, detail: describeError(err) };
  }
}

/** Indexer API `GET /v1/status` (02 §3): answers with the expected chain ID. */
export async function checkApi(apiUrl: string, chainId: string): Promise<CheckResult> {
  try {
    const { status, body } = await getJson(`${apiUrl}/v1/status`);
    if (status !== 200) return { ok: false, detail: `HTTP ${status}` };
    const s = body as { chainId?: string; height?: number; indexerLagBlocks?: number };
    if (s.chainId !== chainId)
      return { ok: false, detail: `chainId "${String(s.chainId)}", expected "${chainId}"` };
    return { ok: true, detail: `height ${s.height ?? '?'}, lag ${s.indexerLagBlocks ?? '?'}` };
  } catch (err) {
    return { ok: false, detail: describeError(err) };
  }
}

/** Postgres: connects to the indexer database created by the init script. */
export async function checkPostgres(url: string, expectedDb: string): Promise<CheckResult> {
  const sql = postgres(url, { max: 1, connect_timeout: 2, idle_timeout: 1, onnotice: () => {} });
  try {
    const rows = await sql<{ db: string }[]>`select current_database() as db`;
    const db = rows[0]?.db;
    if (db !== expectedDb) return { ok: false, detail: `connected to "${String(db)}"` };
    return { ok: true, detail: `database ${db}` };
  } catch (err) {
    return { ok: false, detail: describeError(err) };
  } finally {
    await sql.end({ timeout: 1 }).catch(() => undefined);
  }
}

/** Redis: raw RESP `PING` → `+PONG` (no client library needed). */
export function checkRedis(host: string, port: number): Promise<CheckResult> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let buffer = '';
    const done = (r: CheckResult) => {
      socket.destroy();
      resolve(r);
    };
    socket.setTimeout(HTTP_TIMEOUT_MS, () => done({ ok: false, detail: 'timeout' }));
    socket.on('connect', () => socket.write('PING\r\n'));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (!buffer.includes('\r\n')) return;
      done(
        buffer.startsWith('+PONG')
          ? { ok: true, detail: 'PONG' }
          : { ok: false, detail: buffer.trim() },
      );
    });
    socket.on('error', (err) => done({ ok: false, detail: describeError(err) }));
  });
}

export interface WaitOptions {
  timeoutMs: number;
  intervalMs?: number;
  onAttempt?: (result: CheckResult, attempt: number) => void;
}

/** Polls `check` until it succeeds or the timeout expires; returns the last result. */
export async function waitFor(check: Check, opts: WaitOptions): Promise<CheckResult> {
  const deadline = Date.now() + opts.timeoutMs;
  const interval = opts.intervalMs ?? 1_000;
  let attempt = 0;
  for (;;) {
    attempt++;
    const result = await check();
    opts.onAttempt?.(result, attempt);
    if (result.ok || Date.now() + interval > deadline) return result;
    await new Promise((r) => setTimeout(r, interval));
  }
}
