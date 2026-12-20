import { describe, expect, it } from 'vitest';
import { AuthInfo, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import type { BroadcastResult, DegenClient, IndexedTxResult } from '../src/client.ts';
import { getNetwork } from '../src/config.ts';
import { TxError } from '../src/errors.ts';
import { GasCache, DEFAULT_GAS } from '../src/gas.ts';
import { msgs } from '../src/index.ts';
import { deriveTA } from '../src/ta.ts';
import { TxManager, txHashOf, type TxWatcher } from '../src/tx.ts';
import { LocalSigner } from '../src/wallet/local.ts';

// TEST ONLY public mnemonic (chain/scripts/genesis/test-mnemonics.env).
const ALICE =
  'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash';
const BOB = 'maw1n9anqmzv0pmr2csv3gjwdajcmtsunupmjcvywd';

/**
 * In-memory chain behind the DegenClient surface TxManager uses: checks the signer sequence of
 * every broadcast exactly like the ante handler (sdk code 32 with "expected N, got M").
 */
class FakeChain {
  readonly network = getNetwork('local');
  sequence = 5;
  readonly accountNumber = 11;
  readonly included = new Map<string, IndexedTxResult>();
  readonly memos: string[] = [];
  readonly gasLimits: number[] = [];
  broadcasts = 0;
  simulations = 0;
  failNextBroadcastWith: BroadcastResult | null = null;

  async getAccount(address: string) {
    return {
      address,
      accountNumber: String(this.accountNumber),
      sequence: String(this.sequence),
      pubKey: null,
    };
  }
  async simulate(txBytes: Uint8Array): Promise<{ gasUsed: number; gasWanted: number }> {
    this.simulations++;
    const raw = TxRaw.decode(txBytes);
    const auth = AuthInfo.decode(raw.authInfoBytes);
    const seq = Number(auth.signerInfos[0]?.sequence ?? -1n);
    if (seq !== this.sequence)
      throw new TxError({
        codespace: 'sdk',
        code: 32,
        rawLog: `account sequence mismatch, expected ${this.sequence}, got ${seq}`,
      });
    return { gasUsed: 61_000, gasWanted: 0 };
  }
  async broadcastSync(txBytes: Uint8Array): Promise<BroadcastResult> {
    this.broadcasts++;
    const hash = txHashOf(txBytes);
    if (this.failNextBroadcastWith) {
      const r = { ...this.failNextBroadcastWith, txHash: hash };
      this.failNextBroadcastWith = null;
      return r;
    }
    const raw = TxRaw.decode(txBytes);
    const auth = AuthInfo.decode(raw.authInfoBytes);
    const body = TxBody.decode(raw.bodyBytes);
    const seq = Number(auth.signerInfos[0]?.sequence ?? -1n);
    if (seq !== this.sequence) {
      return {
        txHash: hash,
        code: 32,
        codespace: 'sdk',
        rawLog: `account sequence mismatch, expected ${this.sequence}, got ${seq}: incorrect account sequence`,
      };
    }
    this.sequence++;
    this.memos.push(body.memo);
    this.gasLimits.push(Number(auth.fee?.gasLimit ?? 0n));
    this.included.set(hash, {
      hash,
      height: 100 + this.included.size,
      code: 0,
      codespace: '',
      rawLog: '',
      gasUsed: 58_000,
      gasWanted: Number(auth.fee?.gasLimit ?? 0n),
      events: [],
      timestamp: new Date(0).toISOString(),
    });
    return { txHash: hash, code: 0, codespace: '', rawLog: '' };
  }
  async getTx(hash: string): Promise<IndexedTxResult | null> {
    return this.included.get(hash) ?? null;
  }
}

function setup(opts: { watcher?: TxWatcher; gas?: GasCache } = {}) {
  const chain = new FakeChain();
  const signer = LocalSigner.fromMnemonic(ALICE);
  const tx = new TxManager({
    client: chain as unknown as DegenClient,
    signer,
    appId: 'trade',
    watcher: opts.watcher,
    pollIntervalMs: 5,
    gasCache: opts.gas,
  });
  const send = async (amount: number) =>
    msgs.bank.send({
      from: await tx.address(),
      to: BOB,
      amount: [{ denom: 'udegen', amount: String(amount) }],
    });
  return { chain, tx, send };
}

describe('TxManager', () => {
  it('sends 10 txs back to back without waiting for inclusion and without sequence mismatch', async () => {
    const { chain, tx, send } = setup();
    const results = [];
    for (let i = 0; i < 10; i++)
      results.push(await tx.send([await send(i + 1)], { waitForInclusion: false }));
    expect(results.map((r) => r.sequence)).toEqual([
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
      '13',
      '14',
    ]);
    expect(chain.broadcasts).toBe(10);
    expect(chain.sequence).toBe(15);
    expect(new Set(results.map((r) => r.txHash)).size).toBe(10);
  });

  it('serializes 10 concurrent sends (one sign+broadcast at a time)', async () => {
    const { chain, tx, send } = setup();
    const batch = await Promise.all(
      Array.from({ length: 10 }, async (_, i) =>
        tx.send([await send(i + 1)], { waitForInclusion: false }),
      ),
    );
    expect(batch.map((r) => Number(r.sequence)).sort((a, b) => a - b)).toEqual([
      5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
    ]);
    expect(chain.broadcasts).toBe(10);
  });

  it('tags every memo with the app id and keeps the user memo after " | "', async () => {
    const { chain, tx, send } = setup();
    await tx.send([await send(1)], { waitForInclusion: false });
    await tx.send([await send(1)], {
      waitForInclusion: false,
      memo: 'gm',
      memoExtras: { ref: 'abc' },
    });
    expect(chain.memos).toEqual(['degen:app=trade;v=1', 'degen:app=trade;v=1;ref=abc | gm']);
  });

  it('re-reads the sequence once after a mismatch (another device used the account)', async () => {
    const { chain, tx, send } = setup();
    await tx.send([await send(1)], { waitForInclusion: false });
    chain.sequence += 3; // three txs from another wallet
    const r = await tx.send([await send(2)], { waitForInclusion: false });
    expect(r.sequence).toBe('9');
    expect(chain.broadcasts).toBe(3);
  });

  it('does not retry other chain errors and humanizes them', async () => {
    const { chain, tx, send } = setup();
    await tx.address();
    chain.failNextBroadcastWith = {
      txHash: '',
      code: 5,
      codespace: 'sdk',
      rawLog: 'insufficient funds: 1udegen is smaller than 2udegen',
    };
    const err = await tx
      .send([await send(1)], { waitForInclusion: false })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TxError);
    expect((err as TxError).title).toBe('Not enough DEGEN');
    expect((err as TxError).txCode).toBe(5);
    expect(chain.broadcasts).toBe(1);
  });

  it('estimates gas with simulate × 1.3 for unknown msgs and caches it', async () => {
    const { chain, tx, send } = setup();
    const m = await send(1);
    const gas = await tx.estimateGas([m]);
    expect(gas).toBe(Math.ceil(61_000 * 1.3));
    await tx.estimateGas([m]);
    expect(chain.simulations).toBe(1);
  });

  it('starts known msgs from the P02 gas ceilings without simulating', async () => {
    const { chain, tx } = setup();
    const addr = await tx.address();
    const buy = msgs.launchpad.buy({
      buyer: addr,
      ta: deriveTA(addr, '00'.repeat(32)),
      quoteIn: '1000000',
      minTokensOut: '1',
    });
    expect(await tx.estimateGas([buy])).toBe(DEFAULT_GAS['/degen.launchpad.v1.MsgBuy']);
    expect(chain.simulations).toBe(0);
  });

  it('waits for inclusion over the watcher, with REST polling as the fallback', async () => {
    const seen: string[] = [];
    const watcher: TxWatcher = {
      waitTx: async (hash) => {
        seen.push(hash);
        return null; // socket cannot help: polling must finish the job
      },
    };
    const { tx, send } = setup({ watcher });
    const statuses: string[] = [];
    const r = await tx.send([await send(1)], { onStatus: (s) => statuses.push(s) });
    expect(r.height).toBe(100);
    expect(r.gasUsed).toBe(58_000);
    expect(seen).toEqual([r.txHash]);
    expect(statuses).toEqual(['signing', 'broadcasting', 'pending']);
  });

  it('learns the real gas from included txs', async () => {
    const gas = new GasCache();
    const { tx, send } = setup({ gas });
    await tx.send([await send(1)]);
    expect(gas.get('/cosmos.bank.v1beta1.MsgSend')).toBeGreaterThanOrEqual(Math.ceil(58_000 * 1.3));
  });
});
