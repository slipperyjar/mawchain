import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { checkApi, checkRedis, checkRpc, waitFor } from '../lib/health.ts';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

async function http(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => server.close(() => r())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function tcp(reply: string): Promise<number> {
  const server = createTcpServer((socket) => socket.on('data', () => socket.end(reply)));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => server.close(() => r())));
  return (server.address() as AddressInfo).port;
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

describe('checkRpc', () => {
  const status = (network: string) => ({
    jsonrpc: '2.0',
    id: -1,
    result: {
      node_info: { network },
      sync_info: { latest_block_height: '42', catching_up: false },
    },
  });

  it('passes when /status reports the expected chain ID', async () => {
    const url = await http((req, res) =>
      req.url === '/status' ? json(res, 200, status('degen-local-1')) : json(res, 404, {}),
    );
    expect(await checkRpc(url, 'degen-local-1')).toEqual({ ok: true, detail: 'height 42' });
  });

  it('fails on another network, HTTP errors and closed ports', async () => {
    const other = await http((_req, res) => json(res, 200, status('cosmoshub-4')));
    expect((await checkRpc(other, 'degen-local-1')).ok).toBe(false);
    const broken = await http((_req, res) => json(res, 500, {}));
    expect(await checkRpc(broken, 'degen-local-1')).toEqual({ ok: false, detail: 'HTTP 500' });
    expect((await checkRpc('http://127.0.0.1:1', 'degen-local-1')).ok).toBe(false);
  });
});

describe('checkApi', () => {
  it('reads NetworkStatus from GET /v1/status', async () => {
    const url = await http((req, res) =>
      req.url === '/v1/status'
        ? json(res, 200, { chainId: 'degen-local-1', height: 10, indexerLagBlocks: 0 })
        : json(res, 404, {}),
    );
    expect(await checkApi(url, 'degen-local-1')).toEqual({ ok: true, detail: 'height 10, lag 0' });
    expect((await checkApi(url, 'degen-devnet-1')).ok).toBe(false);
  });
});

describe('checkRedis', () => {
  it('accepts +PONG and rejects anything else', async () => {
    expect(await checkRedis('127.0.0.1', await tcp('+PONG\r\n'))).toEqual({
      ok: true,
      detail: 'PONG',
    });
    expect(await checkRedis('127.0.0.1', await tcp('-LOADING Redis is loading\r\n'))).toEqual({
      ok: false,
      detail: '-LOADING Redis is loading',
    });
    expect((await checkRedis('127.0.0.1', 1)).ok).toBe(false);
  });
});

describe('waitFor', () => {
  it('retries until the check passes', async () => {
    let calls = 0;
    const result = await waitFor(async () => ({ ok: ++calls === 3, detail: `try ${calls}` }), {
      timeoutMs: 1_000,
      intervalMs: 5,
    });
    expect(result).toEqual({ ok: true, detail: 'try 3' });
  });

  it('gives up after the timeout with the last result', async () => {
    const started = Date.now();
    const result = await waitFor(async () => ({ ok: false, detail: 'nope' }), {
      timeoutMs: 60,
      intervalMs: 20,
    });
    expect(result).toEqual({ ok: false, detail: 'nope' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
