/**
 * Deep links of 02 §8: `/?from={chain}&to=degen&asset={symbol}` (deposit) and
 * `/?from=degen&to={chain}&asset={symbol}` (withdrawal); `amount` is an optional display amount.
 * Unknown networks or assets are dropped rather than guessed: a bad link opens the default form.
 */
import { DEGEN_ID, chainById, externalChains, findAsset, type Direction } from './networks.ts';

export interface BridgeSearch {
  from?: string;
  to?: string;
  asset?: string;
  amount?: string;
}

/** What the form opens with. */
export interface BridgeIntent {
  dir: Direction;
  /** the external network */
  chain: string;
  /** asset key `{chain}:{address}`, or null for the network's first asset */
  asset: string | null;
  amount: string;
}

const AMOUNT_RE = /^\d{1,30}(\.\d{1,18})?$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ASSET_RE = /^[A-Za-z0-9.-]{1,64}$/;

/** Normalizes a display amount from a link: accepts "1,5" and ".5", rejects signs and exponents. */
export function parseLinkAmount(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  let s = String(raw).trim().replace(',', '.');
  if (s.startsWith('.')) s = `0${s}`;
  return AMOUNT_RE.test(s) ? s : '';
}

const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** TanStack Router `validateSearch` for `/`: keeps only the known keys, well-formed. */
export function validateBridgeSearch(search: Record<string, unknown>): BridgeSearch {
  const out: BridgeSearch = {};
  const from = str(search.from).toLowerCase();
  const to = str(search.to).toLowerCase();
  const asset = str(search.asset);
  if (ID_RE.test(from)) out.from = from;
  if (ID_RE.test(to)) out.to = to;
  if (ASSET_RE.test(asset)) out.asset = asset;
  const amount = parseLinkAmount(search.amount);
  if (amount) out.amount = amount;
  return out;
}

/**
 * The transfer a link asks for. One side must be Degen; when both or neither are, the external
 * side wins and the direction defaults to a deposit. No networks configured → null.
 */
export function intentFromSearch(s: BridgeSearch): BridgeIntent | null {
  const fromChain = chainById(s.from);
  const toChain = chainById(s.to);
  const dir: Direction = !fromChain && toChain ? 'out' : 'in';
  const chain = fromChain ?? toChain ?? externalChains()[0] ?? null;
  if (!chain) return null;
  const asset = findAsset(chain.id, s.asset);
  return { dir, chain: chain.id, asset: asset?.key ?? null, amount: parseLinkAmount(s.amount) };
}

/** Search params that describe the current form (for `navigate({ search, replace: true })`). */
export function searchFromIntent(i: BridgeIntent, symbol: string | null): BridgeSearch {
  const out: BridgeSearch =
    i.dir === 'in' ? { from: i.chain, to: DEGEN_ID } : { from: DEGEN_ID, to: i.chain };
  if (symbol) out.asset = symbol;
  if (i.amount) out.amount = i.amount;
  return out;
}
