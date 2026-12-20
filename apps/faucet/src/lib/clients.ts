/**
 * Network and faucet client of the app. The faucet service is always reached on the app's own
 * origin (`/api`: the Vite proxy in dev, the Netlify proxy in production) so the session cookie
 * rides along. On localnet the indexer API is proxied too (`/v1`), see vite.config.ts.
 */
import { getEnv, type DegenEnv } from '@degen/config';
import { DegenFaucet, getNetwork, type FetchLike, type Network } from '@degen/sdk';

export function appNetwork(env: DegenEnv = getEnv(), loc: Location = window.location): Network {
  if (env !== 'local') return getNetwork(env);
  const ws = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return getNetwork('local', { api: `${loc.origin}/v1`, apiWs: `${ws}//${loc.host}/v1/ws` });
}

export function appFaucet(loc: Location = window.location, fetch?: FetchLike): DegenFaucet {
  return new DegenFaucet({ baseUrl: `${loc.origin}/api`, fetch });
}
