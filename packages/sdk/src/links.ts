/**
 * Canonical cross-app links (02 §8). Same shape as the interim copy in `@degen/ui` (P07), which
 * now re-exports from here. Hosts come from @degen/config — never hardcode.
 */
import { CHAIN, DENOM, appUrl, getEnv, type AppName, type DegenEnv } from '@degen/config';
import type { Address, Denom, TokenAddress } from '@degen/types';

const enc = encodeURIComponent;

function qs(params: Record<string, string | number | null | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${enc(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/** All app pages of one token: the `<OpenIn ta=… />` row (02 §8). */
export interface TokenLinks {
  pump: string;
  trade: string;
  screener: string;
  swap: string;
  scan: string;
}

export function createLinks(env: DegenEnv) {
  const base = (app: AppName) => appUrl(app, env).replace(/\/$/, '');
  const pumpToken = (ta: TokenAddress) => `${base('pump')}/t/${enc(ta)}`;
  const tradeToken = (ta: TokenAddress) => `${base('trade')}/t/${enc(ta)}`;
  const screenerToken = (ta: TokenAddress) => `${base('screener')}/t/${enc(ta)}`;
  const scanTx = (hash: string) => `${base('scan')}/tx/${enc(hash)}`;
  const scanAddress = (addr: Address) => `${base('scan')}/address/${enc(addr)}`;
  const scanToken = (ta: TokenAddress) => `${base('scan')}/token/${enc(ta)}`;
  const swapHome = (p: { in?: Denom; out?: Denom; amount?: string } = {}) =>
    `${base('swap')}/${qs({ in: p.in, out: p.out, amount: p.amount })}`;

  return {
    env,
    app: (app: AppName) => `${base(app)}/`,
    hub: () => `${base('hub')}/`,
    hubStatus: () => `${base('hub')}/status`,
    /** Every app page of a token: `links.token(ta).pump`, `.trade`, `.screener`, `.swap`, `.scan`. */
    token: (ta: TokenAddress): TokenLinks => ({
      pump: pumpToken(ta),
      trade: tradeToken(ta),
      screener: screenerToken(ta),
      swap: swapHome({ in: DENOM.base, out: `t/${ta}` }),
      scan: scanToken(ta),
    }),
    /** Explorer page of a tx. */
    tx: scanTx,
    /** Explorer page of an address (account, TA or collection). */
    address: scanAddress,
    wallet: {
      home: () => `${base('wallet')}/`,
      send: (p: { to?: Address; denom?: Denom; amount?: string } = {}) =>
        `${base('wallet')}/send${qs({ to: p.to, denom: p.denom, amount: p.amount })}`,
    },
    swap: {
      home: swapHome,
      pool: (id: number) => `${base('swap')}/pool/${id}`,
      pools: () => `${base('swap')}/pools`,
    },
    pump: {
      home: () => `${base('pump')}/`,
      token: pumpToken,
      create: () => `${base('pump')}/create`,
      profile: (addr: Address) => `${base('pump')}/profile/${enc(addr)}`,
    },
    trade: {
      home: () => `${base('trade')}/`,
      token: tradeToken,
      pulse: () => `${base('trade')}/pulse`,
      portfolio: () => `${base('trade')}/portfolio`,
      tracker: () => `${base('trade')}/tracker`,
    },
    screener: {
      home: () => `${base('screener')}/`,
      token: screenerToken,
      new: () => `${base('screener')}/new`,
      gainers: () => `${base('screener')}/gainers`,
      embed: (ta: TokenAddress) => `${base('screener')}/embed/${enc(ta)}`,
    },
    scan: {
      home: () => `${base('scan')}/`,
      tx: scanTx,
      address: scanAddress,
      token: scanToken,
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
