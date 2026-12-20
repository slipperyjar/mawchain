/**
 * Service health for status pages and operator docs (P16): probes of the public CometBFT RPC
 * (`/status`), the Indexer API (`/healthz`, 02 §3), the faucet service (`GET /status`, P09 §2) and
 * the network manifest `peers.json` (02 §12.3). Browser-light: no CosmJS, no protobuf.
 *
 * Every probe resolves (never rejects) with `ok: false` and a short `error` when the target is down,
 * slow or answers something unexpected, so a status page can render all rows from one Promise.all.
 */
import { APP_URLS, ENDPOINTS, getEnv, type DegenEnv } from '@degen/config';
import { request, type FetchLike } from './http.ts';

export interface ProbeOptions {
  fetch?: FetchLike;
  /** Per-probe timeout. Default 4 s: a status page must not hang on one dead node. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Clock for latency, injectable in tests. */
  now?: () => number;
}

interface ProbeBase {
  url: string;
  ok: boolean;
  /** Round trip of the probe request in ms; null when it failed before an answer. */
  latencyMs: number | null;
  /** Short reason when `ok` is false. */
  error: string | null;
}

export interface RpcProbe extends ProbeBase {
  height: number | null;
  /** Unix ms of the latest block. */
  latestBlockTime: number | null;
  catchingUp: boolean | null;
  /** Chain id the node reports (`node_info.network`). */
  network: string | null;
  /** Node binary version (`node_info.version` is CometBFT; the app version is in abci_info). */
  version: string | null;
}

export interface ApiHealthProbe extends ProbeBase {
  /** HTTP status of `/healthz`: 200 healthy, 503 degraded (missing env or a dependency down). */
  httpStatus: number | null;
  db: 'ok' | 'down' | null;
  redis: 'ok' | 'down' | null;
  rpc: 'ok' | 'down' | null;
  indexerHeight: number | null;
  indexerLagBlocks: number | null;
  /** Names of missing optional env variables (never values). */
  missingEnv: string[];
}

export interface HttpProbe extends ProbeBase {
  httpStatus: number | null;
  /** Parsed JSON body (unknown shape) or null. */
  body: unknown;
}

const DEFAULT_TIMEOUT = 4_000;

function errText(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'TimeoutError' || /timed out/i.test(e.message)) return 'timeout';
    // fetch rejects with a TypeError on DNS, TLS, CORS and connection failures; browsers word it
    // differently ("Failed to fetch", "Load failed", "NetworkError ..."), so normalise it.
    if (e instanceof TypeError) return 'unreachable';
    return e.message.slice(0, 120) || e.name;
  }
  return String(e).slice(0, 120);
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  return null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

async function timed(
  url: string,
  path: string,
  opts: ProbeOptions,
): Promise<{ status: number; body: unknown; latencyMs: number }> {
  const now = opts.now ?? Date.now;
  const t0 = now();
  const res = await request(
    url,
    path,
    { signal: opts.signal },
    { fetch: opts.fetch, timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT, retries: 0 },
  );
  return { status: res.status, body: res.body, latencyMs: Math.max(0, now() - t0) };
}

const trim = (u: string) => u.replace(/\/+$/, '');

/** CometBFT RPC `GET /status`: height, block time, catching up, network. */
export async function probeRpc(rpcUrl: string, opts: ProbeOptions = {}): Promise<RpcProbe> {
  const url = trim(rpcUrl);
  const empty: RpcProbe = {
    url,
    ok: false,
    latencyMs: null,
    error: null,
    height: null,
    latestBlockTime: null,
    catchingUp: null,
    network: null,
    version: null,
  };
  try {
    const r = await timed(url, '/status', opts);
    if (r.status !== 200) return { ...empty, latencyMs: r.latencyMs, error: `HTTP ${r.status}` };
    const result = (r.body as { result?: Record<string, unknown> } | null)?.result;
    const sync = result?.['sync_info'] as Record<string, unknown> | undefined;
    const node = result?.['node_info'] as Record<string, unknown> | undefined;
    const height = num(sync?.['latest_block_height']);
    if (height === null) return { ...empty, latencyMs: r.latencyMs, error: 'not a CometBFT RPC' };
    const t = str(sync?.['latest_block_time']);
    const time = t ? Date.parse(t) : NaN;
    const catchingUp = typeof sync?.['catching_up'] === 'boolean' ? sync['catching_up'] : null;
    return {
      url,
      ok: catchingUp !== true,
      latencyMs: r.latencyMs,
      error: catchingUp === true ? 'catching up' : null,
      height,
      latestBlockTime: Number.isFinite(time) ? time : null,
      catchingUp,
      network: str(node?.['network']),
      version: str(node?.['version']),
    };
  } catch (e) {
    return { ...empty, error: errText(e) };
  }
}

/**
 * Indexer API `GET /healthz` (outside `/v1`, 02 §3). `apiOrigin` is the API host without `/v1`
 * (`https://api.{DOMAIN}`), as in `ENDPOINTS[env].api`.
 */
export async function probeApiHealth(
  apiOrigin: string,
  opts: ProbeOptions = {},
): Promise<ApiHealthProbe> {
  const url = trim(apiOrigin).replace(/\/v1$/, '');
  const empty: ApiHealthProbe = {
    url,
    ok: false,
    latencyMs: null,
    error: null,
    httpStatus: null,
    db: null,
    redis: null,
    rpc: null,
    indexerHeight: null,
    indexerLagBlocks: null,
    missingEnv: [],
  };
  try {
    const r = await timed(url, '/healthz', opts);
    const b = (r.body ?? {}) as Record<string, unknown>;
    const dep = (v: unknown) => (v === 'ok' || v === 'down' ? v : null);
    const missing = Array.isArray(b['missingEnv'])
      ? b['missingEnv'].filter((x): x is string => typeof x === 'string')
      : [];
    const out: ApiHealthProbe = {
      ...empty,
      latencyMs: r.latencyMs,
      httpStatus: r.status,
      db: dep(b['db']),
      redis: dep(b['redis']),
      rpc: dep(b['rpc']),
      indexerHeight: num(b['indexerHeight']),
      indexerLagBlocks: num(b['indexerLagBlocks']),
      missingEnv: missing,
    };
    if (r.status !== 200 && r.status !== 503) return { ...out, error: `HTTP ${r.status}` };
    const down = (['db', 'redis', 'rpc'] as const).filter((k) => out[k] === 'down');
    if (down.length) return { ...out, error: `${down.join(', ')} down` };
    if (r.status === 503) return { ...out, error: 'degraded' };
    return { ...out, ok: true };
  } catch (e) {
    return { ...empty, error: errText(e) };
  }
}

/** Any JSON endpoint: up when it answers 2xx within the timeout. */
export async function probeHttp(
  url: string,
  path = '',
  opts: ProbeOptions = {},
): Promise<HttpProbe> {
  const base = trim(url);
  try {
    const r = await timed(base, path, opts);
    const ok = r.status >= 200 && r.status < 300;
    return {
      url: `${base}${path}`,
      ok,
      latencyMs: r.latencyMs,
      error: ok ? null : `HTTP ${r.status}`,
      httpStatus: r.status,
      body: r.body,
    };
  } catch (e) {
    return {
      url: `${base}${path}`,
      ok: false,
      latencyMs: null,
      error: errText(e),
      httpStatus: null,
      body: null,
    };
  }
}

// ------------------------------------------------------------------ service URLs

export interface ServiceUrls {
  /** CometBFT RPC behind the TLS proxy (01 §16). */
  rpc: string;
  /** Cosmos REST gateway. */
  rest: string;
  /** gRPC host:port: `grpc.{DOMAIN}:443` behind the proxy, the node's own 9090 on localnet. */
  grpc: string;
  /** Indexer API origin, without `/v1`. */
  api: string;
  apiWs: string;
  /** Faucet service base: `https://faucet.{DOMAIN}/api` (P09 §2), the service's own port on localnet. */
  faucetApi: string;
  /** Live network manifest on the RPC proxy (02 §12.3); null on localnet. */
  peersJson: string | null;
  /** Keplr-compatible chain info on the hub (01 §16). */
  chainInfoJson: string;
}

/** Localnet ports that `chain.json` does not carry (00 §6): the node's gRPC and the faucet service. */
export const LOCAL_PORTS = { grpc: 9090, faucet: 8090 } as const;

/** Public service URLs of an environment, from `chain.json` (plus `LOCAL_PORTS` on localnet). */
export function serviceUrls(env: DegenEnv = getEnv()): ServiceUrls {
  const e = ENDPOINTS[env];
  const apps = APP_URLS[env];
  const host = (u: string) => u.replace(/^[a-z]+:\/\//, '').replace(/[/:].*$/, '');
  const local = env === 'local';
  return {
    rpc: e.rpc,
    rest: e.rest,
    grpc: local
      ? `${host(e.rpc)}:${LOCAL_PORTS.grpc}`
      : `${host(e.rpc).replace(/^rpc\./, 'grpc.')}:443`,
    api: e.api,
    apiWs: e.apiWs,
    faucetApi: local ? `http://${host(e.rpc)}:${LOCAL_PORTS.faucet}` : `${trim(apps.faucet)}/api`,
    peersJson: local ? null : `${trim(e.rpc)}/peers.json`,
    chainInfoJson: `${trim(apps.hub)}/chain-info.json`,
  };
}

// ------------------------------------------------------------------ peers.json (02 §12.3)

export interface PeersAsset {
  url: string;
  sha256: string;
}

export interface PeersBinary {
  name: string;
  version: string;
  height: number;
  assets: Record<string, PeersAsset>;
}

export interface PeersManifest {
  schemaVersion: number;
  network: string;
  chainId: string;
  updatedAt: string;
  genesis: PeersAsset;
  binaries: PeersBinary[];
  cosmovisor: { version: string; assets: Record<string, PeersAsset> } | null;
  seeds: string[];
  persistentPeers: string[];
  endpoints: { rpc: string[]; rest: string[]; grpc: string[] };
  stateSync: {
    enabled: boolean;
    rpcServers: string[];
    /** 0 means no trust point yet (young chain or the hub snapshot). */
    trustHeight: number;
    trustHash: string;
    trustPeriod: string;
    snapshotInterval: number;
  } | null;
  dockerImage: string | null;
}

export class ManifestError extends Error {
  override name = 'ManifestError';
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

function asset(v: unknown, where: string): PeersAsset {
  const o = (v ?? {}) as Record<string, unknown>;
  const url = str(o['url']);
  const sha = str(o['sha256']);
  if (!url || !sha) throw new ManifestError(`${where}: url and sha256 are required`);
  return { url, sha256: sha };
}

function assets(v: unknown, where: string): Record<string, PeersAsset> {
  const out: Record<string, PeersAsset> = {};
  for (const [k, a] of Object.entries((v ?? {}) as Record<string, unknown>)) {
    out[k] = asset(a, `${where}.${k}`);
  }
  return out;
}

/** Validates the fields a reader relies on (schema: `infra/public/peers.schema.json`). */
export function parsePeersManifest(raw: unknown): PeersManifest {
  if (!raw || typeof raw !== 'object') throw new ManifestError('manifest is not an object');
  const m = raw as Record<string, unknown>;
  const schemaVersion = num(m['schemaVersion']);
  if (schemaVersion !== 1)
    throw new ManifestError(`unsupported schemaVersion ${String(m['schemaVersion'])}`);
  const chainId = str(m['chainId']);
  const network = str(m['network']);
  if (!chainId || !network) throw new ManifestError('chainId and network are required');
  const ep = (m['endpoints'] ?? {}) as Record<string, unknown>;
  const ss = m['stateSync'] as Record<string, unknown> | undefined;
  const cv = m['cosmovisor'] as Record<string, unknown> | undefined;
  const binaries = (Array.isArray(m['binaries']) ? m['binaries'] : []).map((b, i) => {
    const o = (b ?? {}) as Record<string, unknown>;
    const name = str(o['name']);
    const version = str(o['version']);
    const height = num(o['height']);
    if (!name || !version || height === null)
      throw new ManifestError(`binaries[${i}]: name, version and height are required`);
    return { name, version, height, assets: assets(o['assets'], `binaries[${i}].assets`) };
  });
  return {
    schemaVersion,
    network,
    chainId,
    updatedAt: str(m['updatedAt']) ?? '',
    genesis: asset(m['genesis'], 'genesis'),
    binaries,
    cosmovisor: cv
      ? { version: str(cv['version']) ?? '', assets: assets(cv['assets'], 'cosmovisor.assets') }
      : null,
    seeds: strings(m['seeds']),
    persistentPeers: strings(m['persistentPeers']),
    endpoints: { rpc: strings(ep['rpc']), rest: strings(ep['rest']), grpc: strings(ep['grpc']) },
    stateSync: ss
      ? {
          enabled: ss['enabled'] === true,
          rpcServers: strings(ss['rpcServers']),
          trustHeight: num(ss['trustHeight']) ?? 0,
          trustHash: str(ss['trustHash']) ?? '',
          trustPeriod: str(ss['trustPeriod']) ?? '',
          snapshotInterval: num(ss['snapshotInterval']) ?? 0,
        }
      : null,
    dockerImage: str(m['dockerImage']),
  };
}

export interface ManifestResult {
  manifest: PeersManifest;
  /** Which URL answered: the live file or the fallback snapshot. */
  source: string;
}

/**
 * Reads the first manifest that answers: the live file on the RPC proxy, then e.g. the hub snapshot
 * (`/peers.json`). Throws ManifestError with the last reason when none is usable.
 */
export async function fetchPeersManifest(
  urls: readonly string[],
  opts: ProbeOptions = {},
): Promise<ManifestResult> {
  let last = 'no manifest URL';
  for (const u of urls) {
    const r = await probeHttp(u, '', opts);
    if (!r.ok) {
      last = `${u}: ${r.error ?? 'unavailable'}`;
      continue;
    }
    try {
      return { manifest: parsePeersManifest(r.body), source: u };
    } catch (e) {
      last = `${u}: ${errText(e)}`;
    }
  }
  throw new ManifestError(last);
}
