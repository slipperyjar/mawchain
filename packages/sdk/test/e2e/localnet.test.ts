/**
 * Integration against a running localnet (`make -C chain localnet`), everything through the SDK and
 * the local signer (P05 §3). Run: `DEGEN_E2E=1 pnpm --filter @degen/sdk test:e2e`.
 *
 * Scenario: create a coin (vanity TA via grindSalt) → buy → sell → buy to graduation → swap on the
 * graduation pool → NFT collection, mint, list, buy → name registration → amino-only signing (the
 * Keplr/Leap Ledger path) for a bank send and a curve buy. Every sent msg is also decoded.
 *
 * Keys are the TEST ONLY mnemonics of chain/scripts/genesis/test-mnemonics.env.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { DegenClient } from '../../src/client.ts';
import { decodeMsg } from '../../src/decode/index.ts';
import { msgs } from '../../src/index.ts';
import { Router } from '../../src/router.ts';
import { deriveCollectionAddress, denomFromTA, deriveTA, grindSalt } from '../../src/ta.ts';
import { TxManager } from '../../src/tx.ts';
import { LocalSigner } from '../../src/wallet/local.ts';
import { randomBytes, toHex } from '../../src/bytes.ts';
import type { EncodeObject } from '../../src/types.ts';

const ALICE =
  'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash';
const BOB =
  'material word warfare patrol busy transfer load figure left planet one dizzy fortune melody firm have record spring legal expect manage album jelly neck';
const DEGEN = 1_000_000n;

describe.runIf(process.env.DEGEN_E2E === '1')('localnet e2e (P05 §3)', () => {
  const client = new DegenClient({ network: 'local' });
  const alice = LocalSigner.fromMnemonic(ALICE);
  const bob = LocalSigner.fromMnemonic(BOB);
  const aliceTx = new TxManager({ client, signer: alice, appId: 'pump', pollIntervalMs: 250 });
  const bobTx = new TxManager({ client, signer: bob, appId: 'nft', pollIntervalMs: 250 });
  const router = new Router(client.routerSource());
  const sent: EncodeObject[] = [];
  const send = async (tx: TxManager, m: EncodeObject[], gasHint?: string) => {
    sent.push(...m);
    const r = await tx.send(m, { gasHint });
    expect(r.code).toBe(0);
    return r;
  };
  let ta = '';
  let suffix = '';

  beforeAll(async () => {
    const lp = await client.getLaunchpadParams();
    suffix = lp.requiredTaSuffix;
    const acc = await client.getAccount(alice.address);
    expect(acc, 'alice must exist on the localnet (make -C chain localnet)').not.toBeNull();
  });

  it('creates a coin with a vanity TA and buys and sells it on the curve', async () => {
    const { salt, ta: found } = await grindSalt(alice.address, suffix);
    ta = found;
    expect(ta.endsWith(suffix)).toBe(true);
    expect(deriveTA(alice.address, salt)).toBe(ta);
    await send(aliceTx, [
      msgs.launchpad.create({
        creator: alice.address,
        salt,
        symbol: 'E2E',
        name: 'SDK e2e coin',
        metadata: { description: 'TEST ONLY' },
      }),
    ]);
    const curve = await client.getCurve(ta);
    expect(curve?.curve.complete).toBe(false);

    const buy = await router.quote({
      denomIn: 'udegen',
      denomOut: denomFromTA(ta),
      amount: 25n * DEGEN,
      side: 'exactIn',
      slippageBps: 100,
      sender: alice.address,
    });
    expect(buy.venue).toBe('curve');
    const onChain = await client.quoteBuyOnChain(ta, String(25n * DEGEN));
    expect(onChain.tokensOut).toBe(buy.expectedOut); // SDK math = chain math, to the base unit
    await send(aliceTx, buy.msgs);

    const sell = await router.quote({
      denomIn: denomFromTA(ta),
      denomOut: 'udegen',
      amount: BigInt(buy.expectedOut) / 2n,
      side: 'exactIn',
      slippageBps: 100,
      sender: alice.address,
    });
    await send(aliceTx, sell.msgs);
  }, 120_000);

  it('graduates the coin with one big buy and swaps on the new pool', async () => {
    const buy = await router.quote({
      denomIn: 'udegen',
      denomOut: denomFromTA(ta),
      amount: 20_000n * DEGEN,
      side: 'exactIn',
      slippageBps: 100,
      sender: alice.address,
    });
    expect(buy.completesCurve).toBe(true);
    await send(aliceTx, buy.msgs, buy.gasHint);
    const curve = await client.getCurve(ta);
    expect(curve?.curve.complete).toBe(true);
    const pools = await client.getPoolsByDenom(denomFromTA(ta));
    expect(pools).toHaveLength(1);

    const swap = await router.quote({
      denomIn: 'udegen',
      denomOut: denomFromTA(ta),
      amount: 10n * DEGEN,
      side: 'exactIn',
      slippageBps: 100,
      sender: alice.address,
    });
    expect(swap.venue).toBe('amm');
    expect(swap.route[0]?.poolId).toBe(Number(pools[0]!.id));
    await send(aliceTx, swap.msgs);
  }, 120_000);

  it('creates an NFT collection, mints, lists, and sells to another wallet', async () => {
    const salt = toHex(randomBytes(32));
    const collection = deriveCollectionAddress(alice.address, salt);
    await send(aliceTx, [
      msgs.nftlaunch.createCollection({
        creator: alice.address,
        salt,
        symbol: 'E2EN',
        name: 'SDK e2e collection',
        baseUri: 'https://media.degen.example/e2e/',
        maxSupply: 10,
        royaltyBps: 500,
        phases: [
          {
            name: 'Public',
            start: Date.now() - 60_000,
            price: String(2n * DEGEN),
            perWalletLimit: 5,
          },
        ],
      }),
    ]);
    expect(await client.getCollection(collection)).not.toBeNull();
    await send(aliceTx, [
      msgs.nftlaunch.mint({ minter: alice.address, collection, phaseIndex: 0, quantity: 2 }),
    ]);
    expect(await client.mintedBy(collection, 0, alice.address)).toBe(2);
    await send(aliceTx, [
      msgs.nftmarket.list({
        seller: alice.address,
        collection,
        nftId: '1',
        price: String(5n * DEGEN),
      }),
    ]);
    const listing = await client.getNftListing(collection, '1');
    expect(listing?.price).toBe(String(5n * DEGEN));
    await send(bobTx, [
      msgs.nftmarket.buy({
        buyer: bob.address,
        listingIds: [listing!.id],
        maxTotal: String(5n * DEGEN),
      }),
    ]);
    expect(await client.getNftListing(collection, '1')).toBeNull();
  }, 120_000);

  it('registers a name and resolves it both ways', async () => {
    const name = `e2e${Date.now().toString(36)}`;
    await send(bobTx, [msgs.names.register({ owner: bob.address, name, years: 1 })]);
    const r = await client.resolveName(name);
    expect(r?.address).toBe(bob.address);
    expect(r?.record?.owner).toBe(bob.address);
  }, 60_000);

  it('signs in amino-only mode (Ledger path of Keplr/Leap) for bank and degen msgs', async () => {
    const amino = new TxManager({
      client,
      signer: alice.aminoOnly(),
      address: alice.address,
      appId: 'wallet',
      pollIntervalMs: 250,
    });
    await send(amino, [
      msgs.bank.send({
        from: alice.address,
        to: bob.address,
        amount: [{ denom: 'udegen', amount: '1234' }],
      }),
    ]);
    await send(amino, [
      msgs.bank.send({
        from: alice.address,
        to: bob.address,
        amount: [{ denom: denomFromTA(ta), amount: '1000' }],
      }),
    ]);
    const { salt, ta: t2 } = await grindSalt(alice.address, suffix);
    await send(amino, [
      msgs.launchpad.create({
        creator: alice.address,
        salt,
        symbol: 'AMN',
        name: 'Amino coin',
        devBuyQuote: String(5n * DEGEN),
        minTokensOut: '1',
      }),
    ]);
    expect((await client.getCurve(t2))?.curve.complete).toBe(false);
  }, 120_000);

  it('decodes every message it sent', () => {
    expect(sent.length).toBeGreaterThanOrEqual(12);
    for (const m of sent) {
      const d = decodeMsg(m);
      expect(d.known, m.typeUrl).toBe(true);
      expect(d.summary.length).toBeGreaterThan(0);
    }
  });
});
