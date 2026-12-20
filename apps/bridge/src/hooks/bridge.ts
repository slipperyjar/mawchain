/**
 * Bridge data: x/bridge params, status and limits through the SDK chain client; external balances,
 * pause flags and release checks through viem / @solana/kit against the RPCs from config. Trackers
 * poll until every step is done.
 */
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import type { BridgeChain } from '@degen/config';
import { bridgeV1 } from '@degen/proto-ts';
import { useDegen } from '@degen/react';
import type { AssetLimits } from '../lib/form.ts';
import { evmBalance, evmDepositState, evmLocked, evmPaused, evmReleased } from '../lib/evm.ts';
import type { AssetInfo } from '../lib/networks.ts';
import { chainById } from '../lib/networks.ts';
import {
  solanaBalance,
  solanaDepositState,
  solanaLocked,
  solanaPaused,
  solanaReleased,
} from '../lib/solana.ts';
import { address as solAddress } from '@solana/kit';
import {
  inboundSteps,
  isFailed,
  isFinished,
  outboundSteps,
  type InboundProgress,
  type Step,
  type TrackId,
} from '../lib/track.ts';

const KEY = 'bridge';

export function useBridgeParams() {
  const { client } = useDegen();
  return useQuery({
    queryKey: [KEY, 'params'],
    queryFn: () => client.getBridgeParams(),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useBridgeStatus() {
  const { client } = useDegen();
  return useQuery({
    queryKey: [KEY, 'status'],
    queryFn: () => client.getBridgeStatus(),
    refetchInterval: 15_000,
  });
}

const tsMs = (t: { seconds: string; nanos: number } | undefined): number | null => {
  if (!t) return null;
  const ms = Number(t.seconds) * 1000 + Math.floor(t.nanos / 1e6);
  return ms > 0 ? ms : null;
};

/** Limits of an asset (params + rolling window); `null` data when the chain does not list it. */
export function useAssetLimits(asset: AssetInfo | null) {
  const { client } = useDegen();
  return useQuery({
    queryKey: [KEY, 'limits', asset?.ta ?? ''],
    enabled: !!asset,
    refetchInterval: 15_000,
    queryFn: async (): Promise<AssetLimits | null> => {
      const r = await client.getBridgeLimits((asset as AssetInfo).ta);
      if (!r?.asset) return null;
      return {
        enabled: r.asset.enabled,
        min: BigInt(r.asset.minAmount || '0'),
        maxPerTx: BigInt(r.asset.maxPerTx || '0'),
        dailyLimit: BigInt(r.asset.dailyLimit || '0'),
        remaining: BigInt(r.remaining || '0'),
        nextRelease: tsMs(r.nextRelease),
      };
    },
  });
}

/** Whether the external contract or program is paused (null: not deployed here). */
export function useExternalPaused(chain: BridgeChain | null) {
  return useQuery({
    queryKey: [KEY, 'ext-paused', chain?.id ?? ''],
    enabled: !!chain,
    refetchInterval: 30_000,
    retry: 1,
    queryFn: () => {
      const c = chain as BridgeChain;
      return c.kind === 'evm' ? evmPaused(c) : solanaPaused(c);
    },
  });
}

/** Balance of the source asset on the external network. */
export function useExternalBalance(
  chain: BridgeChain | null,
  asset: AssetInfo | null,
  owner: string | null,
) {
  return useQuery({
    queryKey: [KEY, 'ext-balance', chain?.id ?? '', asset?.address ?? '', owner ?? ''],
    enabled: !!chain && !!asset && !!owner,
    refetchInterval: 15_000,
    queryFn: () => {
      const c = chain as BridgeChain;
      const a = asset as AssetInfo;
      return c.kind === 'evm'
        ? evmBalance(c, a, owner as Address)
        : solanaBalance(c, a, solAddress(owner as string));
    },
  });
}

/** Locked on the external network vs supply on Degen: the public side of reconciliation. */
export function useLocked(asset: AssetInfo) {
  const chain = chainById(asset.chain);
  return useQuery({
    queryKey: [KEY, 'locked', asset.key],
    enabled: !!chain?.bridgeAddress,
    refetchInterval: 60_000,
    retry: 1,
    queryFn: () => {
      const c = chain as BridgeChain;
      return c.kind === 'evm' ? evmLocked(c, asset) : solanaLocked(c, asset);
    },
  });
}

export interface InboundView {
  chain: BridgeChain;
  steps: Step[];
  inbound: bridgeV1.Inbound | null;
  finished: boolean;
  failed: boolean;
}

/** Deposit tracker: origin inclusion and confirmations, then x/bridge votes and the mint. */
export function useInboundTrack(id: Extract<TrackId, { dir: 'in' }> | null) {
  const { client } = useDegen();
  const chain = chainById(id?.chain);
  return useQuery({
    queryKey: [KEY, 'track-in', id?.chain ?? '', id?.tx ?? '', id?.index ?? -1],
    enabled: !!id && !!chain,
    refetchInterval: (q) => (q.state.data?.finished || q.state.data?.failed ? false : 4_000),
    queryFn: async (): Promise<InboundView> => {
      const c = chain as BridgeChain;
      const t = id as Extract<TrackId, { dir: 'in' }>;
      const [origin, q] = await Promise.all([
        c.kind === 'evm' ? evmDepositState(c, t.tx as `0x${string}`) : solanaDepositState(c, t.tx),
        client.getBridgeInbound(t.chain, t.tx, t.index),
      ]);
      const status = q?.inbound?.status;
      const progress: InboundProgress = {
        kind: c.kind,
        origin: q ? 'included' : origin.origin,
        confirmations: origin.confirmations,
        required: c.kind === 'solana' ? 2 : c.confirmations,
        votes: q ? q.votes : null,
        threshold: q ? q.threshold : null,
        status:
          status === bridgeV1.InboundStatus.INBOUND_STATUS_MINTED
            ? 'minted'
            : status === bridgeV1.InboundStatus.INBOUND_STATUS_QUEUED
              ? 'queued'
              : status === bridgeV1.InboundStatus.INBOUND_STATUS_PENDING
                ? 'pending'
                : null,
      };
      const steps = inboundSteps(progress);
      return {
        chain: c,
        steps,
        inbound: q?.inbound ?? null,
        finished: isFinished(steps),
        failed: isFailed(steps),
      };
    },
  });
}

export interface OutboundView {
  chain: BridgeChain | null;
  steps: Step[];
  outbound: bridgeV1.Outbound | null;
  finished: boolean;
  failed: boolean;
}

/** Withdrawal tracker: x/bridge signatures, then the release on the target network. */
export function useOutboundTrack(id: bigint | null) {
  const { client } = useDegen();
  return useQuery({
    queryKey: [KEY, 'track-out', id?.toString() ?? ''],
    enabled: id !== null,
    refetchInterval: (q) => (q.state.data?.finished ? false : 4_000),
    queryFn: async (): Promise<OutboundView | null> => {
      const r = await client.getBridgeOutbound(id as bigint);
      if (!r?.outbound) return null;
      const o = r.outbound;
      const chain = chainById(o.destChain);
      const signed = o.status === bridgeV1.OutboundStatus.OUTBOUND_STATUS_SIGNED;
      let released: boolean | null = null;
      if (chain && signed) {
        released = await (
          chain.kind === 'evm'
            ? evmReleased(chain, id as bigint)
            : solanaReleased(chain, id as bigint)
        ).catch(() => null);
      }
      const steps = outboundSteps({
        burn: 'done',
        signatures: r.signatures,
        threshold: r.threshold,
        signed,
        released,
      });
      return { chain, steps, outbound: o, finished: isFinished(steps), failed: isFailed(steps) };
    },
  });
}

/** `burn.{hash}` → the outbound id from the tx's EventOutboundRequested (null while not included). */
export function useBurnLookup(hash: string | null) {
  const { client } = useDegen();
  return useQuery({
    queryKey: [KEY, 'burn', hash ?? ''],
    enabled: !!hash,
    refetchInterval: (q) => (q.state.data && q.state.data.state !== 'pending' ? false : 3_000),
    queryFn: async (): Promise<{
      state: 'pending' | 'failed' | 'done';
      id: bigint | null;
      log: string;
    }> => {
      const tx = await client.getTx(hash as string);
      if (!tx) return { state: 'pending', id: null, log: '' };
      if (tx.code !== 0) return { state: 'failed', id: null, log: tx.rawLog };
      return { state: 'done', id: outboundIdFromEvents(tx.events), log: '' };
    },
  });
}

/** Reads `outbound_id` of `degen.bridge.v1.EventOutboundRequested` (typed event: JSON-encoded values). */
export function outboundIdFromEvents(
  events: ReadonlyArray<{
    type: string;
    attributes: ReadonlyArray<{ key: string; value: string }>;
  }>,
): bigint | null {
  const ev = events.find((e) => e.type === 'degen.bridge.v1.EventOutboundRequested');
  const raw = ev?.attributes.find((a) => a.key === 'outbound_id')?.value;
  if (!raw) return null;
  const v = raw.replace(/^"|"$/g, '');
  return /^\d{1,20}$/.test(v) ? BigInt(v) : null;
}
