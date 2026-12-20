import { describe, expect, it } from 'vitest';
import {
  ManifestError,
  fetchPeersManifest,
  parsePeersManifest,
  probeApiHealth,
  probeHttp,
  probeRpc,
  serviceUrls,
} from '../src/health.ts';
import { injectedSuggestWallets, suggestChain, suggestChainInfo } from '../src/suggest.ts';
import type { FetchLike } from '../src/http.ts';

type Route = (url: string) => { status: number; body: unknown } | Error;

function fakeFetch(route: Route): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const r = route(url);
    if (r instanceof Error) throw r;
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), {
      status: r.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}

const clock = () => {
  let t = 1_000;
  return () => (t += 25);
};

const RPC_STATUS = {
  jsonrpc: '2.0',
  id: -1,
  result: {
    node_info: { network: 'degen-testnet-1', version: '0.38.27' },
    sync_info: {
      latest_block_height: '120345',
      latest_block_time: '2026-12-09T10:00:00.5Z',
      catching_up: false,
    },
  },
};

const MANIFEST = {
  schemaVersion: 1,
  network: 'testnet',
  chainId: 'degen-testnet-1',
  updatedAt: '2026-12-08T12:00:00Z',
  genesis: { url: 'https://rpc.degen.example/genesis.json', sha256: 'ab'.repeat(32) },
  binaries: [
    {
      name: 'genesis',
      version: 'v0.1.0',
      height: 1,
      assets: {
        'linux/amd64': { url: 'https://rpc.degen.example/bin/degend', sha256: 'cd'.repeat(32) },
      },
    },
  ],
  cosmovisor: { version: 'v1.7.3', assets: {} },
  seeds: ['abc@1.2.3.4:26656'],
  persistentPeers: ['def@5.6.7.8:26656'],
  endpoints: {
    rpc: ['https://rpc.degen.example'],
    rest: ['https://rest.degen.example'],
    grpc: ['grpc.degen.example:443'],
  },
  stateSync: {
    enabled: true,
    rpcServers: ['https://rpc.degen.example', 'https://rpc.degen.example'],
    trustHeight: 0,
    trustHash: '',
    trustPeriod: '16h0m0s',
    snapshotInterval: 1000,
  },
  dockerImage: 'ghcr.io/owner/degend',
};

describe('probeRpc', () => {
  it('reads height, block time and network from /status', async () => {
    const f = fakeFetch(() => ({ status: 200, body: RPC_STATUS }));
    const p = await probeRpc('https://rpc.degen.example/', { fetch: f, now: clock() });
    expect(f.calls).toEqual(['https://rpc.degen.example/status']);
    expect(p).toMatchObject({
      ok: true,
      height: 120345,
      network: 'degen-testnet-1',
      catchingUp: false,
      latencyMs: 25,
      error: null,
    });
    expect(p.latestBlockTime).toBe(Date.parse('2026-12-09T10:00:00.5Z'));
  });

  it('marks a catching-up node as not ok', async () => {
    const body = structuredClone(RPC_STATUS);
    body.result.sync_info.catching_up = true;
    const p = await probeRpc('https://rpc', { fetch: fakeFetch(() => ({ status: 200, body })) });
    expect(p.ok).toBe(false);
    expect(p.error).toBe('catching up');
    expect(p.height).toBe(120345);
  });

  it('never rejects: HTTP errors, garbage and network errors become ok=false', async () => {
    expect(
      (await probeRpc('https://a', { fetch: fakeFetch(() => ({ status: 502, body: '' })) })).error,
    ).toBe('HTTP 502');
    expect(
      (
        await probeRpc('https://a', {
          fetch: fakeFetch(() => ({ status: 200, body: { hello: 1 } })),
        })
      ).error,
    ).toBe('not a CometBFT RPC');
    const down = await probeRpc('https://a', {
      fetch: fakeFetch(() => new TypeError('fetch failed')),
    });
    expect(down).toMatchObject({ ok: false, error: 'unreachable', latencyMs: null });
  });

  it('times out on a hanging node', async () => {
    const hang: FetchLike = (_u, init) =>
      new Promise((_, rej) =>
        init?.signal?.addEventListener('abort', () => rej(init.signal?.reason)),
      );
    const p = await probeRpc('https://slow', { fetch: hang, timeoutMs: 20 });
    expect(p).toMatchObject({ ok: false, error: 'timeout' });
  });
});

describe('probeApiHealth', () => {
  it('hits /healthz outside /v1 and reports lag', async () => {
    const f = fakeFetch(() => ({
      status: 200,
      body: {
        missingEnv: [],
        db: 'ok',
        redis: 'ok',
        rpc: 'ok',
        indexerHeight: 100,
        indexerLagBlocks: 1,
      },
    }));
    const p = await probeApiHealth('https://api.degen.example/v1', { fetch: f });
    expect(f.calls).toEqual(['https://api.degen.example/healthz']);
    expect(p).toMatchObject({ ok: true, indexerHeight: 100, indexerLagBlocks: 1, httpStatus: 200 });
  });

  it('names the failed dependency on 503', async () => {
    const f = fakeFetch(() => ({
      status: 503,
      body: {
        missingEnv: ['X_CLIENT_ID'],
        db: 'ok',
        redis: 'down',
        rpc: 'ok',
        indexerHeight: 0,
        indexerLagBlocks: 0,
      },
    }));
    const p = await probeApiHealth('https://api', { fetch: f });
    expect(p).toMatchObject({ ok: false, error: 'redis down', missingEnv: ['X_CLIENT_ID'] });
  });

  it('reports 503 without a down dependency as degraded', async () => {
    const f = fakeFetch(() => ({
      status: 503,
      body: { missingEnv: ['S3_BUCKET'], db: 'ok', redis: 'ok', rpc: 'ok' },
    }));
    expect((await probeApiHealth('https://api', { fetch: f })).error).toBe('degraded');
  });
});

describe('probeHttp', () => {
  it('is ok on 2xx and keeps the body', async () => {
    const p = await probeHttp('https://faucet.degen.example/api', '/status', {
      fetch: fakeFetch(() => ({ status: 200, body: { off: false } })),
    });
    expect(p).toMatchObject({
      ok: true,
      url: 'https://faucet.degen.example/api/status',
      body: { off: false },
    });
  });
});

describe('serviceUrls', () => {
  it('derives every public URL from chain.json', () => {
    const t = serviceUrls('testnet');
    expect(t.rpc).toBe('https://rpc.degen.example');
    expect(t.grpc).toBe('grpc.degen.example:443');
    expect(t.peersJson).toBe('https://rpc.degen.example/peers.json');
    expect(t.faucetApi).toBe('https://faucet.degen.example/api');
    expect(t.chainInfoJson).toBe('https://degen.example/chain-info.json');
    expect(serviceUrls('devnet').grpc).toBe('grpc.devnet.degen.example:443');
    const l = serviceUrls('local');
    expect(l.peersJson).toBeNull();
    expect(l.grpc).toBe('127.0.0.1:9090');
    expect(l.faucetApi).toBe('http://127.0.0.1:8090');
  });
});

describe('peers.json', () => {
  it('parses the 02 §12.3 manifest', () => {
    const m = parsePeersManifest(MANIFEST);
    expect(m.chainId).toBe('degen-testnet-1');
    expect(m.binaries[0]?.assets['linux/amd64']?.sha256).toHaveLength(64);
    expect(m.stateSync?.trustHeight).toBe(0);
    expect(m.endpoints.grpc).toEqual(['grpc.degen.example:443']);
  });

  it('rejects unknown schema versions and missing checksums', () => {
    expect(() => parsePeersManifest({ ...MANIFEST, schemaVersion: 2 })).toThrow(ManifestError);
    expect(() =>
      parsePeersManifest({ ...MANIFEST, genesis: { url: 'https://x/genesis.json' } }),
    ).toThrow(/genesis/);
  });

  it('falls back to the snapshot when the live file is down', async () => {
    const f = fakeFetch((u) =>
      u.startsWith('https://rpc') ? new TypeError('fetch failed') : { status: 200, body: MANIFEST },
    );
    const r = await fetchPeersManifest(['https://rpc.degen.example/peers.json', '/peers.json'], {
      fetch: f,
    });
    expect(r.source).toBe('/peers.json');
    await expect(
      fetchPeersManifest(['https://a/peers.json'], {
        fetch: fakeFetch(() => ({ status: 404, body: '' })),
      }),
    ).rejects.toThrow(/HTTP 404/);
  });
});

describe('suggestChain', () => {
  it('passes the 01 §16 chain info to the wallet', async () => {
    const seen: unknown[] = [];
    const r = await suggestChain('keplr', 'testnet', {
      experimentalSuggestChain: async (info) => void seen.push(info),
    });
    expect(r.chainId).toBe('degen-testnet-1');
    expect(seen[0]).toEqual(suggestChainInfo('testnet'));
    expect(
      (seen[0] as { bech32Config: { bech32PrefixAccAddr: string } }).bech32Config
        .bech32PrefixAccAddr,
    ).toBe('maw');
  });

  it('maps a missing wallet and a rejection to WalletError codes', async () => {
    await expect(suggestChain('leap', 'local', undefined)).rejects.toMatchObject({
      code: 'NOT_INSTALLED',
    });
    await expect(
      suggestChain('keplr', 'local', {
        experimentalSuggestChain: async () => {
          throw new Error('Request rejected');
        },
      }),
    ).rejects.toMatchObject({ code: 'REJECTED' });
  });

  it('lists injected extensions', () => {
    const g = globalThis as Record<string, unknown>;
    g['leap'] = { experimentalSuggestChain: async () => undefined };
    try {
      expect(injectedSuggestWallets()).toEqual(['leap']);
    } finally {
      delete g['leap'];
    }
  });
});
