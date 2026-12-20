/** Test helpers: the faucet suite database (`<TEST_DATABASE_URL db>_faucet`) and fakes. */
import { DENOM } from '@degen/config';
import { connect, createLogger, type Sql } from '@degen/service-shared';
import { ensureDatabase, hasIntegrationEnv, testDbUrl } from '@degen/service-shared/testing';
import type { IndexedTxResult } from '@degen/sdk';
import type { ChainPort, Output } from '../src/chain.ts';
import { migrateFaucet } from '../src/db.ts';
import { loadFaucetEnv, type FaucetEnv } from '../src/env.ts';
import type { AddressSignals, Identity } from '../src/identity.ts';

export { hasIntegrationEnv };

export const log = createLogger('faucet-test', 'silent');

/** The faucet schema dropped and migrated again. */
export async function freshFaucetDb(): Promise<Sql> {
  await ensureDatabase('faucet');
  const sql = connect(testDbUrl('faucet'), { max: 30, appName: 'degen-faucet-test' });
  await sql.unsafe('drop schema if exists faucet cascade');
  await migrateFaucet(sql);
  return sql;
}

export const ONE = 10n ** BigInt(DENOM.exponent);

export function testEnv(over: Record<string, string> = {}): FaucetEnv {
  return loadFaucetEnv({
    DATABASE_URL: 'postgres://unused',
    SESSION_SECRET: 's'.repeat(40),
    INTERNAL_TOKEN: 't'.repeat(30),
    FAUCET_MNEMONIC: 'test only',
    FAUCET_AMOUNT: '1000',
    ...over,
  });
}

/** Identity with fixed sessions (cookie value = address) and per-address signals. */
export function fakeIdentity(signals: Record<string, Partial<AddressSignals>> = {}): Identity & {
  set: (address: string, s: Partial<AddressSignals>) => void;
} {
  const map = new Map(Object.entries(signals));
  return {
    async session(cookie) {
      const m = /(?:^|;\s*)degen_session=([^;]+)/.exec(cookie ?? '');
      return m?.[1] ?? null;
    },
    async signals(address) {
      const s = map.get(address) ?? {};
      return { x: s.x ?? null, txCount: s.txCount ?? 0, hasPrimaryName: s.hasPrimaryName ?? false };
    },
    set(address, s) {
      map.set(address, s);
    },
  };
}

type Behavior = (outputs: Output[]) => { txHash: string } | Error | null;

/** In-memory chain: records batches, answers getTx from `included`. */
export class FakeChain implements ChainPort {
  readonly address = 'maw1faucetfaucetfaucetfaucetfaucetfaucet0';
  bal = 10_000_000n * ONE;
  batches: Output[][] = [];
  included = new Map<string, IndexedTxResult>();
  behavior: Behavior | null = null;
  private n = 0;

  async balance() {
    return this.bal;
  }

  async sendBatch(outputs: Output[], onHash: (h: string) => void) {
    const hash = (++this.n).toString(16).toUpperCase().padStart(64, '0');
    onHash(hash);
    const r = this.behavior?.(outputs);
    if (r instanceof Error) throw r;
    this.batches.push(outputs);
    return r ?? { txHash: hash };
  }

  /** Marks a sent tx as included with `code`. */
  land(hash: string, code = 0, height = 100) {
    this.included.set(hash, {
      hash,
      height,
      code,
      codespace: code ? 'sdk' : '',
      rawLog: '',
      gasUsed: 1,
      gasWanted: 1,
      events: [],
      timestamp: '',
    });
  }

  async getTx(hash: string) {
    return this.included.get(hash) ?? null;
  }
}

/** A deterministic 20-byte account address `maw1…` for test number `i`. */
export async function addr(i: number): Promise<string> {
  const { toBech32 } = await import('@degen/sdk/address');
  const b = new Uint8Array(20);
  new DataView(b.buffer).setUint32(16, i);
  b[0] = 0xd9;
  return toBech32(b);
}
