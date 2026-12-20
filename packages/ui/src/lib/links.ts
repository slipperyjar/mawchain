/**
 * Canonical cross-app links (02 §8). Specified as SDK `links.*`; until P05 lands they live here and
 * P05 takes them over unchanged (DECISIONS.md, P07). Hosts come from @degen/config — never hardcode.
 */
import { CHAIN, appUrl, getEnv, type AppName, type DegenEnv } from '@degen/config';
import type { Address, Denom, TokenAddress } from '@degen/types';

const enc = encodeURIComponent;

function qs(params: Record<string, string | number | null | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${enc(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

export function createLinks(env: DegenEnv) {
  const base = (app: AppName) => appUrl(app, env).replace(/\/$/, '');
  return {
    app: (app: AppName) => `${base(app)}/`,
    hub: () => `${base('hub')}/`,
    hubStatus: () => `${base('hub')}/status`,
    wallet: {
      home: () => `${base('wallet')}/`,
      send: (p: { to?: Address; denom?: Denom; amount?: string } = {}) =>
        `${base('wallet')}/send${qs({ to: p.to, denom: p.denom, amount: p.amount })}`,
    },
    swap: {
      home: (p: { in?: Denom; out?: Denom; amount?: string } = {}) =>
        `${base('swap')}/${qs({ in: p.in, out: p.out, amount: p.amount })}`,
      pool: (id: number) => `${base('swap')}/pool/${id}`,
      pools: () => `${base('swap')}/pools`,
    },
    pump: {
      home: () => `${base('pump')}/`,
      token: (ta: TokenAddress) => `${base('pump')}/t/${enc(ta)}`,
      create: () => `${base('pump')}/create`,
      profile: (addr: Address) => `${base('pump')}/profile/${enc(addr)}`,
    },
    trade: {
      home: () => `${base('trade')}/`,
      token: (ta: TokenAddress) => `${base('trade')}/t/${enc(ta)}`,
      pulse: () => `${base('trade')}/pulse`,
      portfolio: () => `${base('trade')}/portfolio`,
      tracker: () => `${base('trade')}/tracker`,
    },
    screener: {
      home: () => `${base('screener')}/`,
      token: (ta: TokenAddress) => `${base('screener')}/t/${enc(ta)}`,
      new: () => `${base('screener')}/new`,
      gainers: () => `${base('screener')}/gainers`,
      embed: (ta: TokenAddress) => `${base('screener')}/embed/${enc(ta)}`,
    },
    scan: {
      home: () => `${base('scan')}/`,
      tx: (hash: string) => `${base('scan')}/tx/${enc(hash)}`,
      address: (addr: Address) => `${base('scan')}/address/${enc(addr)}`,
      token: (ta: TokenAddress) => `${base('scan')}/token/${enc(ta)}`,
      block: (height: number) => `${base('scan')}/block/${height}`,
      validators: () => `${base('scan')}/validators`,
      name: (name: string) => `${base('scan')}/name/${enc(name)}`,
      pool: (id: number) => `${base('scan')}/pool/${id}`,
    },
    nft: {
      home: () => `${base('nft')}/`,
      collection: (c: string) => `${base('nft')}/c/${enc(c)}`,
      item: (c: string, id: string) => `${base('nft')}/c/${enc(c)}/${enc(id)}`,
      drop: (c: string) => `${base('nft')}/drops/${enc(c)}`,
      user: (addr: Address) => `${base('nft')}/u/${enc(addr)}`,
    },
    bridge: (p: { from?: string; asset?: string } = {}) =>
      `${base('bridge')}/${qs({ from: p.from, to: p.from ? CHAIN.codename : undefined, asset: p.asset })}`,
    names: (name?: string) => `${base('names')}/${name ? enc(name) : ''}`,
    faucet: (address?: Address) => `${base('faucet')}/${qs({ address })}`,
    quests: (ref?: string) => `${base('quests')}/${qs({ ref })}`,
    docs: (path = '') => `${base('docs')}/${path.replace(/^\//, '')}`,
  };
}

export type Links = ReturnType<typeof createLinks>;

let cached: { env: DegenEnv; links: Links } | null = null;

/** Links for the current environment (Vite mode / DEGEN_ENV). */
export function links(): Links {
  const env = getEnv();
  if (!cached || cached.env !== env) cached = { env, links: createLinks(env) };
  return cached.links;
}
