/**
 * Node-side helpers of the terminal E2E: a client on the local network, the other accounts that
 * move the market around the trader (create the coin, graduate it) and the indexer reads the test
 * asserts on. Keys are the TEST ONLY public mnemonics of the localnet, read from the env file
 * (e2e/keplr.ts); they never reach the page.
 */
import {
  DegenApi,
  DegenClient,
  Router,
  TxManager,
  denomFromTA,
  grindSalt,
  msgs,
  type EncodeObject,
  type LocalSigner,
} from '@degen/sdk';
import type { Trade } from '@degen/types';
import { loadMnemonics, signerFor, type TestAccount } from './keplr';

export const DEGEN = 1_000_000n;
export const mnemonics = loadMnemonics();
export const client = new DegenClient({ network: 'local' });
export const api = new DegenApi({ network: 'local' });
const router = new Router(client.routerSource());

const managers = new Map<TestAccount, { signer: LocalSigner; tx: TxManager }>();

/** A TxManager per account (own sequence), created on first use. */
export function account(name: TestAccount) {
  let m = managers.get(name);
  if (!m) {
    const signer = signerFor(name, mnemonics);
    m = { signer, tx: new TxManager({ client, signer, appId: 'trade', pollIntervalMs: 250 }) };
    managers.set(name, m);
  }
  return m;
}

async function send(name: TestAccount, m: EncodeObject[], gasHint?: string) {
  const r = await account(name).tx.send(m, { gasHint });
  if (r.code !== 0) throw new Error(`tx failed: ${r.rawLog}`);
  return r;
}

export async function balance(address: string, denom: string): Promise<bigint> {
  return BigInt(await client.getBalance(address, denom));
}

/** A fresh launchpad coin by `creator` with a small dev buy (it shows up in Pulse → New Pairs). */
export async function createCoin(creator: TestAccount, symbol: string): Promise<string> {
  const lp = await client.getLaunchpadParams();
  const from = account(creator).signer.address;
  const { salt, ta } = await grindSalt(from, lp.requiredTaSuffix);
  await send(creator, [
    msgs.launchpad.create({
      creator: from,
      salt,
      symbol,
      name: `Terminal e2e ${symbol}`,
      metadata: { description: 'TEST ONLY coin of the terminal E2E suite.' },
      devBuyQuote: (5n * DEGEN).toString(),
    }),
  ]);
  return ta;
}

/** `who` buys a coin through the SDK router (curve or pool, whatever the chain says). */
export async function buy(who: TestAccount, ta: string, amount: bigint) {
  const q = await router.quote({
    denomIn: 'udegen',
    denomOut: denomFromTA(ta),
    amount,
    side: 'exactIn',
    slippageBps: 500,
    sender: account(who).signer.address,
  });
  await send(who, q.msgs, q.gasHint);
  return q;
}

/** The rest of the curve, bought by two other accounts: the coin graduates into its pool. */
export async function graduate(ta: string): Promise<number> {
  await buy('ALICE', ta, 1_000n * DEGEN);
  const q = await router.quote({
    denomIn: 'udegen',
    denomOut: denomFromTA(ta),
    amount: 20_000n * DEGEN,
    side: 'exactIn',
    slippageBps: 500,
    sender: account('TREASURY_OP').signer.address,
  });
  if (!q.completesCurve) throw new Error('the buy does not complete the curve');
  await send('TREASURY_OP', q.msgs, q.gasHint);
  const pool = (await client.getPoolsByDenom(denomFromTA(ta)))[0];
  if (!pool) throw new Error('no graduation pool');
  return Number(pool.id);
}

/** Trades of a wallet in a token, as the indexer reports them (newest first). */
export async function walletTrades(address: string, ta: string): Promise<Trade[]> {
  const page = await api.walletTrades(address as never, { ta: ta as never, limit: 100 });
  return page.items;
}

/** Polls `fn` until it returns a value that is not null/false (indexer lag). */
export async function until<T>(
  fn: () => Promise<T | null | false>,
  timeoutMs = 30_000,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last: unknown = null;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v !== null && v !== false) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out${last ? `: ${String(last)}` : ''}`);
}
