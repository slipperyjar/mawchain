/**
 * Server env of the indexer and the API (P06 §5). Secrets come only from the server environment
 * (never VITE_*). Network identity (chain id, prefix, denom, domain) comes from @degen/config,
 * not from env; `DEGEN_ENV` picks local | devnet | testnet.
 *
 * Missing optional settings never crash the process: the feature that needs them answers with a
 * clear error and `/healthz` + `/v1/status` list the missing variable names (names only).
 */
import { BRAND, endpoints, getEnv, type DegenEnv } from '@degen/config';

export interface EnvSource {
  [key: string]: string | undefined;
}

const str = (src: EnvSource, key: string): string | undefined => {
  const v = src[key]?.trim();
  return v ? v : undefined;
};

const int = (src: EnvSource, key: string, def: number, min: number, max: number): number => {
  const v = str(src, key);
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new Error(`${key} must be an integer in [${min}, ${max}], got "${v}"`);
  return n;
};

const bool = (src: EnvSource, key: string, def: boolean): boolean => {
  const v = str(src, key)?.toLowerCase();
  if (v === undefined) return def;
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new Error(`${key} must be a boolean (1/0, true/false), got "${v}"`);
};

/** TRUST_PROXY: a hop count 0..5, or a boolean (true = 1 hop, false = 0). */
const proxyHops = (src: EnvSource, def: number): number => {
  const v = str(src, 'TRUST_PROXY')?.toLowerCase();
  if (v === undefined) return def;
  if (/^[0-5]$/.test(v)) return Number(v);
  if (['true', 'yes', 'on'].includes(v)) return 1;
  if (['false', 'no', 'off'].includes(v)) return 0;
  throw new Error(`TRUST_PROXY must be a hop count 0..5 or true/false, got "${v}"`);
};

const list = (src: EnvSource, key: string): string[] =>
  (str(src, key) ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

export interface CommonEnv {
  env: DegenEnv;
  chainId: string;
  databaseUrl: string;
  redisUrl: string;
  rpcUrl: string;
  restUrl: string;
  logLevel: string;
}

export interface IndexerEnv extends CommonEnv {
  rpcWsUrl: string;
  metricsPort: number;
  /** Prefetch window of the ingester (blocks fetched concurrently). */
  fetchConcurrency: number;
  /** Lag (blocks) above which the ingester runs in backfill mode. */
  backfillLag: number;
  ipfsGateway: string;
  /** Localnet only: NFT metadata from private/loopback hosts and plain http. */
  metadataAllowPrivate: boolean;
  /**
   * URL prefixes read from another base (P15): `METADATA_URL_ALIAS` pairs, plus the NFT URI base
   * (`NFT_URI_BASE_URL`, default `https://media.{DOMAIN}`) read from `NFT_URI_READ_URL` when set.
   */
  metadataUrlAliases: Array<{ from: string; to: string }>;
  statsIntervalMs: number;
}

/**
 * What one API process serves (`API_ROLE`): `all` (REST and the WS hub, the default), `rest`
 * (REST only; WebSocket upgrades are refused) or `ws` (the WS hub and `/healthz` only). Production
 * runs `rest` and `ws` replicas behind one host so the live fan-out never shares an event loop
 * with REST (02 §4).
 */
export type ApiRole = 'all' | 'rest' | 'ws';
export const API_ROLES: readonly ApiRole[] = ['all', 'rest', 'ws'];

export interface ApiEnv extends CommonEnv {
  role: ApiRole;
  port: number;
  host: string;
  metricsPort: number;
  siteUrl: string;
  /** Public base URL of this API (X OAuth callback, local media URLs). */
  publicUrl: string;
  sessionSecret: string | null;
  internalToken: string | null;
  internalAllowedIps: string[];
  /**
   * Sources allowed to call the moderation route `POST /internal/hidden` (P19): its own list,
   * private networks and loopback when empty, so opening `INTERNAL_ALLOWED_IPS` to the internet
   * for serverless callers (P17) never opens moderation with it.
   */
  internalAdminAllowedIps: string[];
  xClientId: string | null;
  xClientSecret: string | null;
  s3: {
    endpoint: string;
    bucket: string;
    accessKey: string;
    secretKey: string;
    region: string;
  } | null;
  mediaBaseUrl: string;
  /**
   * https base of the NFT URIs written on chain by `POST /media/collection` (P15, 02 §7):
   * `NFT_URI_BASE_URL`, default `mediaBaseUrl`, or `https://media.{DOMAIN}` when that is not https.
   */
  nftUriBase: string;
  /** Local env only, without S3: uploads are written here and served by the API at /media. */
  mediaDir: string | null;
  moderators: string[];
  allowedOrigins: string[];
  /**
   * Reverse proxies in front of the API whose X-Forwarded-For entries are trusted (counted from the
   * right): 0 = use the socket address, 1 = nginx on the host (default outside local), 2 = a CDN in
   * front of nginx. Only these hops count, so a client cannot spoof its IP with its own header.
   */
  proxyHops: number;
  validateResponses: boolean;
  /** Public per-IP limits (02 §3: 60 rps burst, 600 per minute). */
  rateLimit: { perSecond: number; perMinute: number };
  /** Missing optional env names, for /healthz and /v1/status (names only). */
  missing: string[];
}

function common(src: EnvSource): CommonEnv {
  const env = getEnv();
  const ep = endpoints(env);
  const databaseUrl = str(src, 'DATABASE_URL');
  const redisUrl = str(src, 'REDIS_URL');
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  if (!redisUrl) throw new Error('REDIS_URL is required');
  return {
    env,
    chainId: ep.chainId,
    databaseUrl,
    redisUrl,
    rpcUrl: (str(src, 'RPC_URL') ?? ep.rpc).replace(/\/+$/, ''),
    restUrl: (str(src, 'REST_URL') ?? ep.rest).replace(/\/+$/, ''),
    logLevel: str(src, 'LOG_LEVEL') ?? 'info',
  };
}

export function loadIndexerEnv(src: EnvSource = process.env): IndexerEnv {
  const c = common(src);
  const ep = endpoints(c.env);
  return {
    ...c,
    rpcWsUrl: str(src, 'RPC_WS_URL') ?? ep.rpcWs,
    metricsPort: int(src, 'METRICS_PORT', 9464, 0, 65535),
    fetchConcurrency: int(src, 'INDEXER_FETCH_CONCURRENCY', 24, 1, 256),
    backfillLag: int(src, 'INDEXER_BACKFILL_LAG', 20, 1, 1_000_000),
    ipfsGateway: (str(src, 'IPFS_GATEWAY') ?? 'https://ipfs.io/ipfs/').replace(/\/*$/, '/'),
    metadataAllowPrivate: bool(src, 'METADATA_ALLOW_PRIVATE_HOSTS', false),
    metadataUrlAliases: [
      ...urlAliases(str(src, 'METADATA_URL_ALIAS')),
      ...nftReadAlias(str(src, 'NFT_URI_BASE_URL'), str(src, 'NFT_URI_READ_URL')),
    ],
    statsIntervalMs: int(src, 'STATS_INTERVAL_MS', 1000, 100, 60_000),
  };
}

/**
 * Optional API settings. Each group turns a feature on; `missing` lists the names of the groups
 * that are off (SITE_URL, MEDIA_BASE_URL, ALLOWED_ORIGINS and X_CLIENT_SECRET have working
 * defaults or are optional, so they are never reported).
 */
export const API_FEATURE_ENV = {
  signIn: ['SESSION_SECRET'],
  internal: ['INTERNAL_TOKEN'],
  xLinking: ['X_CLIENT_ID'],
  media: ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'],
  moderation: ['MODERATORS'],
} as const;

export function loadApiEnv(src: EnvSource = process.env): ApiEnv {
  const c = common(src);
  const sessionSecret = str(src, 'SESSION_SECRET') ?? null;
  if (sessionSecret !== null && sessionSecret.length < 32)
    throw new Error('SESSION_SECRET must be at least 32 characters');
  const internalToken = str(src, 'INTERNAL_TOKEN') ?? null;
  if (internalToken !== null && internalToken.length < 24)
    throw new Error('INTERNAL_TOKEN must be at least 24 characters');
  const s3Endpoint = str(src, 'S3_ENDPOINT');
  const s3Bucket = str(src, 'S3_BUCKET');
  const s3Access = str(src, 'S3_ACCESS_KEY');
  const s3Secret = str(src, 'S3_SECRET_KEY');
  const siteUrl = (
    str(src, 'SITE_URL') ??
    (c.env === 'local' ? 'http://localhost:3000' : `https://${BRAND.domain}`)
  ).replace(/\/+$/, '');
  const publicUrl = (str(src, 'API_PUBLIC_URL') ?? endpoints(c.env).api).replace(/\/+$/, '');
  const s3Configured = !!(s3Endpoint && s3Bucket && s3Access && s3Secret);
  const mediaDir =
    !s3Configured && c.env === 'local' ? (str(src, 'MEDIA_DIR') ?? '.data/media') : null;
  const missing = Object.entries(API_FEATURE_ENV).flatMap(([feature, keys]) =>
    feature === 'media' && mediaDir ? [] : keys.filter((k) => !str(src, k)),
  );
  const role = (str(src, 'API_ROLE')?.toLowerCase() ?? 'all') as ApiRole;
  if (!API_ROLES.includes(role))
    throw new Error(`API_ROLE must be one of ${API_ROLES.join(', ')}, got "${role}"`);
  return {
    ...c,
    role,
    port: int(src, 'PORT', 8080, 0, 65535),
    host: str(src, 'HOST') ?? '0.0.0.0',
    metricsPort: int(src, 'METRICS_PORT', 9465, 0, 65535),
    siteUrl,
    publicUrl,
    sessionSecret,
    internalToken,
    internalAllowedIps: list(src, 'INTERNAL_ALLOWED_IPS'),
    internalAdminAllowedIps: list(src, 'INTERNAL_ADMIN_ALLOWED_IPS'),
    xClientId: str(src, 'X_CLIENT_ID') ?? null,
    xClientSecret: str(src, 'X_CLIENT_SECRET') ?? null,
    s3:
      s3Endpoint && s3Bucket && s3Access && s3Secret
        ? {
            endpoint: s3Endpoint,
            bucket: s3Bucket,
            accessKey: s3Access,
            secretKey: s3Secret,
            region: str(src, 'S3_REGION') ?? 'auto',
          }
        : null,
    mediaBaseUrl: (
      str(src, 'MEDIA_BASE_URL') ??
      (mediaDir ? `${publicUrl}/media` : `https://media.${BRAND.domain}`)
    ).replace(/\/+$/, ''),
    nftUriBase: nftUriBase(
      str(src, 'NFT_URI_BASE_URL'),
      str(src, 'MEDIA_BASE_URL') ??
        (mediaDir ? `${publicUrl}/media` : `https://media.${BRAND.domain}`),
    ),
    mediaDir,
    moderators: list(src, 'MODERATORS'),
    allowedOrigins: list(src, 'ALLOWED_ORIGINS'),
    proxyHops: proxyHops(src, c.env !== 'local' ? 1 : 0),
    validateResponses: bool(src, 'API_VALIDATE_RESPONSES', true),
    rateLimit: {
      perSecond: int(src, 'RATE_LIMIT_PER_SECOND', 60, 1, 1_000_000),
      perMinute: int(src, 'RATE_LIMIT_PER_MINUTE', 600, 1, 10_000_000),
    },
    missing,
  };
}

/**
 * `METADATA_URL_ALIAS`: comma-separated `from=to` pairs of absolute URLs (P15, 02 §7). On localnet
 * the chain keeps `https://media.{DOMAIN}/…` URIs (only https/ipfs pass 01 §10) while the local API
 * serves the files; `NFT_URI_READ_URL` covers that case without naming the domain.
 */
export function urlAliases(raw: string | undefined): Array<{ from: string; to: string }> {
  if (!raw?.trim()) return [];
  return raw.split(',').map((pair) => {
    const i = pair.indexOf('=');
    const from = pair.slice(0, i).trim().replace(/\/+$/, '');
    const to = pair
      .slice(i + 1)
      .trim()
      .replace(/\/+$/, '');
    if (i < 0 || !/^https?:\/\/[^/]+/.test(from) || !/^https?:\/\/[^/]+/.test(to))
      throw new Error(`METADATA_URL_ALIAS: "${pair}" is not from=to with absolute URLs`);
    return { from, to };
  });
}

/**
 * `NFT_URI_READ_URL` (localnet): where the indexer reads documents under the on-chain NFT URI base
 * from, e.g. `http://api:8080/media` inside compose. The base itself stays the public https one.
 */
function nftReadAlias(
  base: string | undefined,
  readUrl: string | undefined,
): Array<{ from: string; to: string }> {
  if (!readUrl) return [];
  return urlAliases(`${nftUriBase(base, '')}=${readUrl}`);
}

/** On-chain NFT URI base: explicit https value, else the media base when it is https, else the public media domain. */
function nftUriBase(explicit: string | undefined, mediaBase: string): string {
  const v = (
    explicit ?? (mediaBase.startsWith('https://') ? mediaBase : `https://media.${BRAND.domain}`)
  ).replace(/\/+$/, '');
  if (!/^https:\/\/[^/\s]+/.test(v)) throw new Error('NFT_URI_BASE_URL must be an https URL');
  return v;
}
