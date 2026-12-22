/**
 * Origin allowlist (02 §1.8): `https://{DOMAIN}`, `https://*.{DOMAIN}` and extra origins from
 * `ALLOWED_ORIGINS`. Localhost is allowed only off the public networks: any port in the local env,
 * the app ports of 00 §6 on devnet. Testnet and mainnet never trust localhost: any local process
 * (a dev server, an npm package) could pass the CSRF check from there; a developer who runs an
 * app locally against testnet adds that origin to `ALLOWED_ORIGINS` of their own deployment.
 * Used by CORS, by the CSRF check on unsafe requests and by the WS upgrade of the API, and by the
 * faucet (P09).
 */
import { APP_PORTS, BRAND, type DegenEnv } from '@degen/config';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function originChecker(env: {
  env: DegenEnv;
  allowedOrigins: readonly string[];
}): (origin: string) => boolean {
  const site = new RegExp(`^https://([a-z0-9-]+\\.)*${escape(BRAND.domain)}$`);
  const localhost = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/;
  const ports = new Set<string>(Object.values(APP_PORTS).map(String));
  const extra = new Set(env.allowedOrigins.map((o) => o.replace(/\/+$/, '')));
  return (origin: string) => {
    if (site.test(origin) || extra.has(origin)) return true;
    const m = localhost.exec(origin);
    if (!m) return false;
    if (env.env === 'local') return true;
    return env.env === 'devnet' && m[2] !== undefined && ports.has(m[2]);
  };
}
