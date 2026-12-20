/**
 * Faucet env (P09 §2, 02 §3.1). Secrets (FAUCET_MNEMONIC, SESSION_SECRET, INTERNAL_TOKEN,
 * TURNSTILE_SECRET) come only from the server environment. Network identity (chain id, denom,
 * domain) comes from @degen/config; `DEGEN_ENV` picks local | devnet | testnet.
 *
 * A missing secret never crashes the process: claims answer 503 `NOT_CONFIGURED` naming the
 * variables, and `/healthz` lists them (names only). Invalid values do crash: a typo in a limit
 * must not silently open the faucet.
 */
import { DENOM, endpoints, getEnv, type DegenEnv } from '@degen/config';
import { toBase } from '@degen/sdk/amount';

export interface EnvSource {
  [key: string]: string | undefined;
}

export interface FaucetEnv {
  env: DegenEnv;
  chainId: string;
  port: number;
  host: string;
  metricsPort: number;
  databaseUrl: string;
  /** Session revocation list of the API (logout); optional. */
  redisUrl: string | null;
  rpcUrl: string;
  restUrl: string;
  /** Indexer API origin without `/v1` (internal meta, primary names). */
  apiUrl: string;
  internalToken: string | null;
  sessionSecret: string | null;
  mnemonic: string | null;
  /** Base payout, udegen. */
  amount: bigint;
  bonusMultiplier: number;
  cooldownMs: number;
  ipPerDay: number;
  globalPerHour: number;
  minXAgeDays: number;
  requireX: boolean;
  batchIntervalMs: number;
  batchSize: number;
  /** `degen_faucet_balance_low` threshold, udegen. */
  lowBalance: bigint;
  queueAlert: number;
  paused: boolean;
  /** Localnet only: every session counts as linked to an old X account. */
  mockX: boolean;
  turnstileSecret: string | null;
  turnstileSiteKey: string | null;
  allowedOrigins: string[];
  proxyHops: number;
  logLevel: string;
  /** Missing secrets that switch claims off (names only). */
  missing: string[];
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

/** Whole or fractional DEGEN (display units, e.g. "1000" or "0.5") → udegen. */
const degen = (src: EnvSource, key: string, def: string): bigint => {
  const v = str(src, key) ?? def;
  let base: bigint;
  try {
    base = BigInt(toBase(v, DENOM.exponent));
  } catch {
    throw new Error(
      `${key} must be an amount of ${DENOM.display} like "1000" or "2.5", got "${v}"`,
    );
  }
  if (base <= 0n) throw new Error(`${key} must be greater than 0`);
  return base;
};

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

export function loadFaucetEnv(src: EnvSource = process.env): FaucetEnv {
  const env = getEnv();
  const ep = endpoints(env);
  const databaseUrl = str(src, 'DATABASE_URL');
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  const sessionSecret = str(src, 'SESSION_SECRET') ?? null;
  if (sessionSecret !== null && sessionSecret.length < 32)
    throw new Error('SESSION_SECRET must be at least 32 characters (the same value as the API)');
  const internalToken = str(src, 'INTERNAL_TOKEN') ?? null;
  if (internalToken !== null && internalToken.length < 24)
    throw new Error('INTERNAL_TOKEN must be at least 24 characters (the same value as the API)');
  const mockX = bool(src, 'FAUCET_MOCK_X', false);
  if (mockX && env !== 'local')
    throw new Error('FAUCET_MOCK_X is a localnet test flag: it is refused outside DEGEN_ENV=local');
  const requireX = bool(src, 'FAUCET_REQUIRE_X', true);
  const turnstileSecret = str(src, 'TURNSTILE_SECRET') ?? null;
  const turnstileSiteKey = str(src, 'TURNSTILE_SITE_KEY') ?? null;
  if ((turnstileSecret === null) !== (turnstileSiteKey === null))
    throw new Error('TURNSTILE_SECRET and TURNSTILE_SITE_KEY are set together or not at all');
  const amount = degen(src, 'FAUCET_AMOUNT', '1000');
  const mnemonic = str(src, 'FAUCET_MNEMONIC') ?? null;

  const missing: string[] = [];
  if (!mnemonic) missing.push('FAUCET_MNEMONIC');
  if (!sessionSecret) missing.push('SESSION_SECRET');
  // X data comes from the internal API; the mock does not need it (meta then only lacks txCount).
  if (requireX && !mockX && !internalToken) missing.push('INTERNAL_TOKEN');
  // The captcha may be off only on localnet.
  if (env !== 'local' && !turnstileSecret) missing.push('TURNSTILE_SECRET', 'TURNSTILE_SITE_KEY');

  return {
    env,
    chainId: ep.chainId,
    port: int(src, 'PORT', 8090, 0, 65535),
    host: str(src, 'HOST') ?? '0.0.0.0',
    metricsPort: int(src, 'METRICS_PORT', 9466, 0, 65535),
    databaseUrl,
    redisUrl: str(src, 'REDIS_URL') ?? null,
    rpcUrl: (str(src, 'RPC_URL') ?? ep.rpc).replace(/\/+$/, ''),
    restUrl: (str(src, 'REST_URL') ?? ep.rest).replace(/\/+$/, ''),
    apiUrl: (str(src, 'API_URL') ?? ep.api).replace(/\/+$/, '').replace(/\/v1$/, ''),
    internalToken,
    sessionSecret,
    mnemonic,
    amount,
    bonusMultiplier: int(src, 'FAUCET_BONUS_MULTIPLIER', 2, 1, 10),
    cooldownMs: int(src, 'FAUCET_COOLDOWN_H', 24, 1, 24 * 30) * 3_600_000,
    ipPerDay: int(src, 'FAUCET_IP_PER_DAY', 3, 1, 10_000),
    globalPerHour: int(src, 'FAUCET_GLOBAL_PER_HOUR', 600, 1, 1_000_000),
    minXAgeDays: int(src, 'FAUCET_MIN_X_AGE_DAYS', 30, 0, 3650),
    requireX,
    batchIntervalMs: int(src, 'FAUCET_BATCH_INTERVAL_MS', 3000, 200, 60_000),
    // x/bank MultiSend has one input; 50 outputs keep a batch well under the block gas limit.
    batchSize: int(src, 'FAUCET_BATCH_SIZE', 50, 1, 50),
    lowBalance: degen(src, 'FAUCET_LOW_BALANCE', '100000'),
    queueAlert: int(src, 'FAUCET_QUEUE_ALERT', 500, 1, 1_000_000),
    paused: bool(src, 'FAUCET_PAUSED', false),
    mockX,
    turnstileSecret,
    turnstileSiteKey,
    allowedOrigins: list(src, 'ALLOWED_ORIGINS'),
    proxyHops: proxyHops(src, env === 'local' ? 0 : 1),
    logLevel: str(src, 'LOG_LEVEL') ?? 'info',
    missing,
  };
}
