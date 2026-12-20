/**
 * Network values for the docs, taken from `@degen/config` at build time (P16 §2: "parameters are
 * substituted from @degen/config, never typed by hand"). Pages write `{{chainId}}`, `{{url.faucet}}`
 * and so on; `cfgPlugin` replaces them in text, inline code, code blocks and link targets. An
 * unknown key fails the build instead of shipping a placeholder.
 */
import {
  APP_URLS,
  BECH32,
  BRAND,
  CHAIN,
  COIN_TYPE,
  COIN_TYPE_STATUS,
  DENOM,
  ENDPOINTS,
  ENVS,
  GAS_PRICE,
  HD_PATH_TEMPLATE,
  MEMO_APP_TAG_PREFIX,
  TA_VANITY_SUFFIX,
  parseEnv,
  type DegenEnv,
} from '@degen/config';
import { serviceUrls } from '@degen/sdk/health';

/** `DEGEN_ENV` picks the network the docs describe; a plain build documents the testnet. */
export function docsEnv(raw: string | undefined = process.env['DEGEN_ENV']): DegenEnv {
  if (raw === undefined || raw === '') return 'testnet';
  const env = parseEnv(raw);
  if (!env) throw new Error(`DEGEN_ENV="${raw}" is not one of ${ENVS.join(', ')}`);
  return env;
}

const trim = (u: string) => u.replace(/\/+$/, '');

/** `https://rpc.x` → `https://rpc.x:443` (CometBFT state sync wants an explicit port). */
export function withPort(url: string): string {
  const u = new URL(url);
  if (u.port) return trim(url);
  return `${u.protocol}//${u.host}:${u.protocol === 'https:' ? 443 : 80}`;
}

/** Every substitutable key → its value for `env`. */
export function configValues(env: DegenEnv): Record<string, string> {
  const e = ENDPOINTS[env];
  const s = serviceUrls(env);
  const values: Record<string, string> = {
    env,
    name: BRAND.name,
    short: BRAND.short,
    domain: BRAND.domain,
    codename: CHAIN.codename,
    chainId: e.chainId,
    'chainId.local': CHAIN.chainIds.local,
    'chainId.devnet': CHAIN.chainIds.devnet,
    'chainId.testnet': CHAIN.chainIds.testnet,
    prefix: BECH32.accAddr,
    valoperPrefix: BECH32.valAddr,
    valconsPrefix: BECH32.consAddr,
    denom: DENOM.base,
    display: DENOM.display,
    exponent: String(DENOM.exponent),
    unit: `1${'0'.repeat(DENOM.exponent)}`,
    coinType: String(COIN_TYPE),
    coinTypeStatus: COIN_TYPE_STATUS,
    hdPath: HD_PATH_TEMPLATE.replace('{index}', '0'),
    gasPrice: `${GAS_PRICE.amount}${GAS_PRICE.denom}`,
    memoPrefix: MEMO_APP_TAG_PREFIX,
    taSuffix: TA_VANITY_SUFFIX ?? '',
    rpc: trim(e.rpc),
    rpcHostPort: withPort(e.rpc),
    rpcWs: e.rpcWs,
    rest: trim(e.rest),
    api: `${trim(e.api)}/v1`,
    apiWs: e.apiWs,
    grpc: s.grpc,
    faucetApi: s.faucetApi,
    chainInfo: s.chainInfoJson,
    peers: s.peersJson ?? 'none (localnet has no manifest)',
    installSh: `${trim(e.rpc)}/install.sh`,
  };
  for (const [app, url] of Object.entries(APP_URLS[env])) values[`url.${app}`] = trim(url);
  return values;
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z][\w.]*)\s*\}\}/g;

export class UnknownPlaceholderError extends Error {
  constructor(key: string, where: string) {
    super(`Unknown docs placeholder {{${key}}}${where ? ` in ${where}` : ''}`);
  }
}

/** Replaces every `{{key}}`; throws on a key that `values` does not have. */
export function substitute(text: string, values: Record<string, string>, where = ''): string {
  if (!text.includes('{{')) return text;
  return text.replace(PLACEHOLDER, (_, key: string) => {
    const v = values[key];
    if (v === undefined) throw new UnknownPlaceholderError(key, where);
    return v;
  });
}

/** True when `text` still holds something that looks like a placeholder. */
export function hasPlaceholder(text: string): boolean {
  return /\{\{\s*[a-zA-Z][\w.]*\s*\}\}/.test(text);
}
