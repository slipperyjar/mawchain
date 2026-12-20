/** Test helpers: the bridge suite database (`<TEST_DATABASE_URL db>_bridge`), a silent logger and fake chains. */
import { bridgeV1 } from '@degen/proto-ts';
import { connect, createLogger, type Sql } from '@degen/service-shared';
import { ensureDatabase, hasIntegrationEnv, testDbUrl } from '@degen/service-shared/testing';
import { type Store, migrateBridge } from '../src/db.ts';
import { createBridgeMetrics } from '../src/metrics.ts';
import {
  type DegenPort,
  type ExternalChain,
  type ExternalDeposit,
  type ReleaseOrder,
  RejectedError,
  TransientError,
} from '../src/ports.ts';

export { hasIntegrationEnv };
export const log = createLogger('bridge-test', 'silent');

export async function freshBridgeDb(): Promise<Sql> {
  await ensureDatabase('bridge');
  const sql = connect(testDbUrl('bridge'), { max: 5, appName: 'degen-bridge-test' });
  await sql.unsafe('drop schema if exists bridge cascade');
  await migrateBridge(sql);
  return sql;
}

export const ME = 'maw1vewsdxxmeraett7ztsaym88jsrv85kzm09u76l';
export const OTHER = 'maw1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqml2nd2';

/** In-memory Store with the same contract as the Postgres one. */
export class MemoryStore {
  cursors = new Map<string, string>();
  rejected = new Map<string, Parameters<Store['reject']>[0] & { attempts: number }>();
  relays = new Map<string, { attempts: number; nextAt: Date; done: boolean; tx: string | null }>();
  reconciles: Array<Parameters<Store['recordReconcile']>[0]> = [];
  async cursor(name: string) {
    return this.cursors.get(name) ?? null;
  }
  async setCursor(name: string, value: string) {
    this.cursors.set(name, value);
  }
  async reject(r: Parameters<Store['reject']>[0]) {
    const k = `${r.chain}/${r.originTxId}/${r.eventIndex}`;
    this.rejected.set(k, { ...r, attempts: (this.rejected.get(k)?.attempts ?? 0) + 1 });
  }
  async rejections() {
    return [...this.rejected.values()];
  }
  async clearRejection(chain: string, tx: string, idx: number) {
    this.rejected.delete(`${chain}/${tx}/${idx}`);
  }
  async rejectionCount() {
    return this.rejected.size;
  }
  async relay(id: bigint) {
    return this.relays.get(id.toString()) ?? null;
  }
  async relayFailed(id: bigint, _chain: string, _e: string, nextAt: Date) {
    const p = this.relays.get(id.toString());
    this.relays.set(id.toString(), {
      attempts: (p?.attempts ?? 0) + 1,
      nextAt,
      done: false,
      tx: null,
    });
  }
  async relayDone(id: bigint, _chain: string, tx: string | null) {
    const p = this.relays.get(id.toString());
    this.relays.set(id.toString(), {
      attempts: p?.attempts ?? 0,
      nextAt: new Date(0),
      done: true,
      tx: tx ?? p?.tx ?? null,
    });
  }
  async recordReconcile(r: Parameters<Store['recordReconcile']>[0]) {
    this.reconciles.push(r);
  }
}

export const asStore = (m: MemoryStore) => m as unknown as Store;

/** A fake x/bridge: votes, outbounds, supply, pause. */
export class FakeDegen implements DegenPort {
  readonly address = ME;
  inbounds = new Map<string, bridgeV1.Inbound>();
  outbounds = new Map<bigint, bridgeV1.Outbound>();
  payloads = new Map<bigint, Uint8Array>();
  supply = new Map<string, bigint>();
  assets: bridgeV1.Asset[] = [];
  paused = false;
  rejectWith: string | null = null;
  transient = false;
  submitted: ExternalDeposit[] = [];
  sigs: Array<{ id: bigint; sig: Uint8Array }> = [];
  pauses: string[] = [];

  async params() {
    return bridgeV1.Params.fromPartial({ assets: this.assets, attesters: [] });
  }
  async status() {
    return bridgeV1.QueryStatusResponse.fromPartial({
      paused: this.paused,
      nextOutboundId: String(this.outbounds.size + 1),
    });
  }
  async inbound(chain: string, tx: string, idx: number) {
    const i = this.inbounds.get(`${chain}/${tx}/${idx}`);
    return i ? bridgeV1.QueryInboundResponse.fromPartial({ inbound: i }) : null;
  }
  async outbound(id: bigint) {
    const o = this.outbounds.get(id);
    return o
      ? bridgeV1.QueryOutboundResponse.fromPartial({
          outbound: o,
          releasePayload: this.payloads.get(id) ?? new Uint8Array(),
        })
      : null;
  }
  async outboundsByStatus(chain: string, status: bridgeV1.OutboundStatus) {
    return [...this.outbounds.values()].filter((o) => o.destChain === chain && o.status === status);
  }
  async limits(ta: string) {
    return this.supply.has(ta)
      ? bridgeV1.QueryLimitsResponse.fromPartial({ supply: this.supply.get(ta)!.toString() })
      : null;
  }
  async submitInbound(d: ExternalDeposit) {
    if (this.transient) throw new TransientError('ErrBridgePaused');
    if (this.rejectWith) throw new RejectedError(this.rejectWith);
    const k = `${d.chain}/${d.originTxId}/${d.eventIndex}`;
    const i = this.inbounds.get(k);
    if (i?.votes.some((v) => v.attester === ME)) return 'duplicate' as const;
    this.inbounds.set(
      k,
      bridgeV1.Inbound.fromPartial({
        chain: d.chain,
        originTxId: d.originTxId,
        eventIndex: d.eventIndex,
        votes: [...(i?.votes ?? []), { attester: ME }],
        status: bridgeV1.InboundStatus.INBOUND_STATUS_PENDING,
      }),
    );
    this.submitted.push(d);
    return 'submitted' as const;
  }
  async submitOutboundSig(id: bigint, sig: Uint8Array) {
    const o = this.outbounds.get(id)!;
    if (o.signatures.some((s) => s.attester === ME)) return 'duplicate' as const;
    o.signatures.push({ attester: ME, signer: 'me', signature: sig });
    this.sigs.push({ id, sig });
    return 'submitted' as const;
  }
  async pause(reason: string) {
    this.paused = true;
    this.pauses.push(reason);
    return 'TXHASH';
  }
  async gasBalance() {
    return 5_000_000n;
  }
}

/** A fake external chain with a deposit list, a vault and a release log. */
export class FakeChain implements ExternalChain {
  readonly kind = 'evm' as const;
  readonly signer = '0xSIGNER';
  deposits: ExternalDeposit[] = [];
  released = new Set<bigint>();
  releases: ReleaseOrder[] = [];
  vault = new Map<string, bigint>();
  isPaused = false;
  failReleases = 0;
  constructor(readonly id: string) {}
  async scan(cursor: string | null) {
    const from = cursor === null ? 0 : Number(cursor);
    const batch = this.deposits.slice(from, from + 2);
    return {
      deposits: batch,
      next: String(from + batch.length),
      lag: this.deposits.length - from - batch.length,
    };
  }
  releasePayload(o: ReleaseOrder) {
    return new TextEncoder().encode(`${o.id}:${o.asset}:${o.recipient}:${o.amount}`);
  }
  async sign(payload: Uint8Array) {
    return Uint8Array.from([...payload].reverse());
  }
  async isReleased(id: bigint) {
    return this.released.has(id);
  }
  async release(o: ReleaseOrder) {
    if (this.failReleases > 0) {
      this.failReleases--;
      throw new Error('rpc down');
    }
    if (this.released.has(o.id)) throw new Error('AlreadyReleased');
    this.released.add(o.id);
    this.releases.push(o);
    return `tx-${o.id}`;
  }
  async locked(asset: string) {
    return this.vault.get(asset) ?? 0n;
  }
  async paused() {
    return this.isPaused;
  }
  async pause() {
    this.isPaused = true;
    return 'pause-tx';
  }
  async gasBalance() {
    return { wallet: '0xRELAYER', balance: 10n ** 18n };
  }
}

export function deps(
  degen: FakeDegen,
  chains: FakeChain[],
  store = new MemoryStore(),
  now?: () => number,
) {
  return {
    degen,
    chains,
    store: asStore(store),
    metrics: createBridgeMetrics(),
    log,
    ...(now ? { now } : {}),
  };
}

export function outbound(
  id: bigint,
  chain: string,
  status: bridgeV1.OutboundStatus,
  amount = 5n,
): bridgeV1.Outbound {
  return bridgeV1.Outbound.fromPartial({
    id: id.toString(),
    destChain: chain,
    destAddress: '0xRECIPIENT',
    originAsset: '0xTOKEN',
    amount: amount.toString(),
    status,
    signatures: [],
  });
}
