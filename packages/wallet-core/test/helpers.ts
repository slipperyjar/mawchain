/**
 * Test helpers: a fake chain client (simulate, broadcast, accounts) with real signing on top, and
 * the TEST ONLY mnemonics of the localnet.
 */
import { getNetwork, type Network } from '@degen/sdk/config';
import type { DegenClient, TxEvent } from '@degen/sdk/client';
import { txHashOf, type NameResolver, type TxError } from '@degen/sdk';
import { TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx';

export const ALICE =
  'staff enlist spread adult cluster across journey need ride help nothing season pool claim sustain drip cigar cube syrup wrestle comfort west adjust dash';
export const BOB =
  'material word warfare patrol busy transfer load figure left planet one dizzy fortune melody firm have record spring legal expect manage album jelly neck';
export const REFERENCE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
export const PASSWORD = 'correct horse battery staple 42';
/** Minimum PBKDF2 cost the SDK accepts: keeps engine tests fast. Production uses 600k. */
export const FAST_KDF = { iterations: 100_000 };
export const FAKE_KDF_NOTE = 'engine tests use the minimum PBKDF2 cost';

export interface FakeChainOptions {
  events?: (address: string) => TxEvent[];
  simulateError?: TxError | null;
  checkTxCode?: number;
}

export class FakeChain {
  readonly network: Network = getNetwork('local');
  readonly broadcasts: Uint8Array[] = [];
  sequences = new Map<string, number>();
  opts: FakeChainOptions;

  constructor(opts: FakeChainOptions = {}) {
    this.opts = opts;
  }

  fund(address: string): void {
    if (!this.sequences.has(address)) this.sequences.set(address, 0);
  }

  client(): DegenClient {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the fake client's methods close over the chain
    const self = this;
    const fake = {
      network: this.network,
      async getAccount(address: string) {
        const seq = self.sequences.get(address);
        return seq === undefined
          ? null
          : { address, accountNumber: '7', sequence: String(seq), pubKey: null };
      },
      async simulate(_tx: Uint8Array) {
        if (self.opts.simulateError) throw self.opts.simulateError;
        return { gasUsed: 100_000, gasWanted: 0, events: [] as TxEvent[] };
      },
      async broadcastSync(txBytes: Uint8Array) {
        self.broadcasts.push(txBytes);
        const code = self.opts.checkTxCode ?? 0;
        return {
          txHash: txHashOf(txBytes),
          code,
          codespace: code ? 'sdk' : '',
          rawLog: code ? 'insufficient funds' : '',
        };
      },
      async getTx(hash: string) {
        return {
          hash,
          height: 42,
          code: 0,
          codespace: '',
          rawLog: '',
          gasUsed: 90_000,
          gasWanted: 130_000,
          events: [],
          timestamp: '',
        };
      },
      async getToken(denom: string) {
        return denom.startsWith('t/') ? { symbol: 'PEPE', decimals: 6 } : null;
      },
      nameResolver(): NameResolver {
        return { resolve: async () => null, reverse: async () => null };
      },
      async rest() {
        return {};
      },
    };
    // Simulate with events for the signer when configured.
    const simulate = fake.simulate;
    fake.simulate = async (tx: Uint8Array) => {
      const r = await simulate(tx);
      return {
        ...r,
        events:
          self.lastAddress && self.opts.events ? self.opts.events(self.lastAddress) : r.events,
      };
    };
    return fake as unknown as DegenClient;
  }

  lastAddress: string | null = null;

  /** Decoded memo of the n-th broadcast. */
  rawTx(n = -1): TxRaw {
    const b = this.broadcasts.at(n);
    if (!b) throw new Error('no broadcast');
    return TxRaw.decode(b);
  }
}

/** A manual scheduler for auto-lock tests. */
export class ManualScheduler {
  at: number | null = null;
  cb: (() => void) | null = null;
  schedule(at: number, cb: () => void): void {
    this.at = at;
    this.cb = cb;
  }
  cancel(): void {
    this.at = null;
    this.cb = null;
  }
  fire(): void {
    const cb = this.cb;
    this.cancel();
    cb?.();
  }
}

export const tick = () => new Promise((r) => setTimeout(r, 0));
