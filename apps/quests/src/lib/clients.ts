/**
 * Network and quests client of the app. The quests functions are always reached on the app's own
 * origin (`/api`: the dev server in dev, the Netlify Function in production) so the session cookie
 * rides along. On localnet the indexer API is proxied too (`/v1`, see vite.config.ts).
 */
import { getEnv, type DegenEnv } from '@degen/config';
import { DegenQuests, getNetwork, type FetchLike, type Network } from '@degen/sdk';

export function appNetwork(env: DegenEnv = getEnv(), loc: Location = window.location): Network {
  if (env !== 'local') return getNetwork(env);
  const ws = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return getNetwork('local', { api: `${loc.origin}/v1`, apiWs: `${ws}//${loc.host}/v1/ws` });
}

export function appQuests(loc: Location = window.location, fetch?: FetchLike): DegenQuests {
  return new DegenQuests({ baseUrl: `${loc.origin}/api`, fetch, retries: 1 });
}
