/**
 * Fills `[data-live-params]` tables with the live parameters of a module, read from the chain REST
 * through @degen/sdk (apps never call fetch themselves, CONTRIBUTING.md). On failure
 * the spec defaults stay and the table says the chain was unreachable.
 */
import { parseEnv } from '@degen/config';
import { DegenClient } from '@degen/sdk/client';
import { getNetwork } from '@degen/sdk/config';
import { formatLive, snakeToCamel, type LiveKind, type LiveModule } from './live-format.ts';

type Params = Record<string, unknown>;

function load(client: DegenClient, module: LiveModule): Promise<Params> {
  const get = {
    launchpad: () => client.getLaunchpadParams(),
    amm: () => client.getAmmParams(),
    names: () => client.getNamesParams(),
    nftlaunch: () => client.getNftlaunchParams(),
    nftmarket: () => client.getNftmarketParams(),
  }[module];
  return get() as unknown as Promise<Params>;
}

function setState(section: Element, state: 'loading' | 'live' | 'error', text: string) {
  const el = section.querySelector<HTMLElement>('.dg-live__state');
  if (!el) return;
  el.dataset['state'] = state;
  el.textContent = text;
}

export async function fillLiveParams(section: HTMLElement, client: DegenClient): Promise<void> {
  const module = section.dataset['module'] as LiveModule;
  setState(section, 'loading', 'Reading the chain…');
  try {
    const params = await load(client, module);
    for (const cell of section.querySelectorAll<HTMLElement>('[data-key]')) {
      const key = snakeToCamel(cell.dataset['key'] ?? '');
      const text = formatLive(cell.dataset['kind'] as LiveKind, params[key]);
      cell.textContent = text ?? 'unexpected value';
    }
    setState(section, 'live', `[ LIVE ] ${client.network.chainId}`);
  } catch {
    setState(section, 'error', 'Chain unreachable: spec defaults only');
  }
}

export function mountLiveParams(root: ParentNode): void {
  const clients = new Map<string, DegenClient>();
  for (const section of root.querySelectorAll<HTMLElement>('[data-live-params]')) {
    const env = parseEnv(section.dataset['env']);
    if (!env) continue;
    let client = clients.get(env);
    if (!client) {
      client = new DegenClient({ network: getNetwork(env) });
      clients.set(env, client);
    }
    void fillLiveParams(section, client);
  }
}
