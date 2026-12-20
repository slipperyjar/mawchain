/**
 * Server env of the quests functions (P17). Secrets live only here, never in `VITE_` variables.
 * A missing variable switches its feature off: the route answers 503 `NOT_CONFIGURED` naming the
 * variable, and `GET /api/health` lists every missing one.
 */
import { ENDPOINTS, parseEnv, type DegenEnv } from '@degen/config';

export interface QuestsEnv {
  env: DegenEnv;
  /** Supabase Postgres connection string (the transaction pooler, port 6543, in production). */
  dbUrl: string | null;
  /** The API's SESSION_SECRET: the `degen_session` cookie is checked with it (02 §6). */
  sessionSecret: string | null;
  /** Origin of the Indexer API that serves `/v1/internal/*` (02 §12.1). */
  indexerUrl: string;
  /** The API's INTERNAL_TOKEN. */
  internalToken: string | null;
  /** Creator key of the badge collections: the only server key of the block; holds gas only. */
  minterMnemonic: string | null;
  rpcUrl: string | undefined;
  restUrl: string | undefined;
  /** Extra origins allowed for unsafe requests besides `https://*.{DOMAIN}` and localhost. */
  allowedOrigins: string[];
}

const str = (src: NodeJS.ProcessEnv, key: string): string | null => {
  const v = src[key]?.trim();
  return v ? v : null;
};

const origin = (raw: string, key: string): string => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${key}="${raw}" is not a URL`);
  }
  return url.origin;
};

export function readEnv(src: NodeJS.ProcessEnv = process.env): QuestsEnv {
  const env = parseEnv(src['DEGEN_ENV']) ?? 'local';
  const secret = str(src, 'SESSION_SECRET');
  if (secret && secret.length < 32)
    throw new Error('SESSION_SECRET must be at least 32 characters (the same value as the API)');
  const token = str(src, 'INTERNAL_TOKEN');
  if (token && token.length < 24)
    throw new Error('INTERNAL_TOKEN must be at least 24 characters (the same value as the API)');
  const indexer = str(src, 'INDEXER_URL');
  return {
    env,
    dbUrl: str(src, 'SUPABASE_DB_URL'),
    sessionSecret: secret,
    indexerUrl: indexer ? origin(indexer, 'INDEXER_URL') : ENDPOINTS[env].api.replace(/\/+$/, ''),
    internalToken: token,
    minterMnemonic: str(src, 'BADGE_MINTER_MNEMONIC'),
    rpcUrl: str(src, 'RPC_URL') ?? undefined,
    restUrl: str(src, 'REST_URL') ?? undefined,
    allowedOrigins: (str(src, 'ALLOWED_ORIGINS') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((o) => origin(o, 'ALLOWED_ORIGINS')),
  };
}

/** Variables the core routes need (everything but badges). */
export function missingCore(e: QuestsEnv): string[] {
  const m: string[] = [];
  if (!e.dbUrl) m.push('SUPABASE_DB_URL');
  if (!e.sessionSecret) m.push('SESSION_SECRET');
  if (!e.internalToken) m.push('INTERNAL_TOKEN');
  return m;
}

/** Variables badge minting needs on top of the core. */
export function missingBadges(e: QuestsEnv): string[] {
  return [...missingCore(e), ...(e.minterMnemonic ? [] : ['BADGE_MINTER_MNEMONIC'])];
}
