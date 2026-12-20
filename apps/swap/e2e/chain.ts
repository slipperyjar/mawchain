/**
 * Node-side helpers for the swap e2e: a client on the local network, the TEST ONLY genesis
 * accounts and the few chain actions the browser tests set up around (create a coin, graduate it).
 * Keys never reach the page: the browser only sees `window.degen`, which calls back into Node.
 */
import {
  DegenClient,
  LocalSigner,
  Router,
  TxManager,
  denomFromTA,
  grindSalt,
  msgs,
  type EncodeObject,
} from '@degen/sdk';

/** TEST ONLY genesis mnemonics (chain/scripts/genesis/test-mnemonics.env). Never fund on a real network. */
export const MNEMONIC = {
  alice:
    'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash',
  bob: 'material word warfare patrol busy transfer load figure left planet one dizzy fortune melody firm have record spring legal expect manage album jelly neck',
} as const;

export const DEGEN = 1_000_000n;

export const client = new DegenClient({ network: 'local' });
export const router = new Router(client.routerSource());
export const alice = LocalSigner.fromMnemonic(MNEMONIC.alice);
export const bob = LocalSigner.fromMnemonic(MNEMONIC.bob);
const aliceTx = new TxManager({ client, signer: alice, appId: 'swap', pollIntervalMs: 250 });

async function send(m: EncodeObject[], gasHint?: string) {
  const r = await aliceTx.send(m, { gasHint });
  if (r.code !== 0) throw new Error(`tx failed: ${r.rawLog}`);
  return r;
}

export async function balance(address: string, denom: string): Promise<bigint> {
  return BigInt(await client.getBalance(address, denom));
}

/** A fresh launchpad coin by alice (vanity TA ground like the SDK e2e). Returns its denom. */
export async function createCoin(symbol: string): Promise<{ ta: string; denom: string }> {
  const lp = await client.getLaunchpadParams();
  const { salt, ta } = await grindSalt(alice.address, lp.requiredTaSuffix);
  await send([
    msgs.launchpad.create({
      creator: alice.address,
      salt,
      symbol,
      name: `Swap e2e ${symbol}`,
      metadata: { description: 'TEST ONLY' },
    }),
  ]);
  return { ta, denom: denomFromTA(ta) };
}

/** Alice buys a coin on its curve (exact in, through the SDK router). */
export async function buyOnCurve(denom: string, amount: bigint) {
  const q = await router.quote({
    denomIn: 'udegen',
    denomOut: denom,
    amount,
    side: 'exactIn',
    slippageBps: 300,
    sender: alice.address,
  });
  await send(q.msgs, q.gasHint);
  return q;
}

/** Alice buys the rest of the curve: the coin graduates into its x/amm pool. Returns the pool id. */
export async function graduate(denom: string): Promise<number> {
  const q = await router.quote({
    denomIn: 'udegen',
    denomOut: denom,
    amount: 20_000n * DEGEN,
    side: 'exactIn',
    slippageBps: 300,
    sender: alice.address,
  });
  if (!q.completesCurve) throw new Error('the buy does not complete the curve');
  await send(q.msgs, q.gasHint);
  const pools = await client.getPoolsByDenom(denom);
  const pool = pools[0];
  if (!pool) throw new Error('no graduation pool');
  return Number(pool.id);
}

/** Sends DEGEN and tokens from alice to an address (sets up bob's side of a test). */
export async function fund(to: string, coins: Array<{ denom: string; amount: bigint }>) {
  await send([
    msgs.bank.send({
      from: alice.address,
      to,
      amount: coins.map((c) => ({ denom: c.denom, amount: c.amount.toString() })),
    }),
  ]);
}
