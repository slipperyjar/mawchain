/**
 * Scan's data hooks: TanStack Query over the SDK clients of `<DegenProvider>` (indexer API, chain
 * REST, CometBFT RPC). Blocks, txs and proposals that ended never change, so they never go stale.
 */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useDegen } from '@degen/react';
import type { Activity, ActivityKind, TxSummary } from '@degen/types';
import { ApiError, type TokenInfo } from '@degen/sdk';
import {
  commitSigners,
  consensusIds,
  mapLimit,
  proposal,
  proposalTally,
  proposals,
  rawTx,
  signingInfo,
  slashingWindow,
  stakingValidator,
} from './chain';
import { decodeAll, referencedTokens } from './decode';

const FOREVER = Number.POSITIVE_INFINITY;

export function useBlocksFeed() {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'blocks', 'latest'],
    queryFn: ({ signal }) => api.blocks({ limit: 12 }, signal),
    refetchInterval: 6_000,
  });
}

export function useTxsFeed() {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'txs', 'latest'],
    queryFn: ({ signal }) => api.txs({ limit: 12 }, signal),
    refetchInterval: 6_000,
  });
}

export function useBlock(height: number) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'block', height],
    queryFn: ({ signal }) => api.block(height, signal),
    enabled: height > 0,
    staleTime: FOREVER,
    retry: (n, e) => n < 1 && !(e instanceof ApiError && e.status === 404),
  });
}

export function useTx(hash: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'tx', hash],
    queryFn: ({ signal }) => api.tx(hash, signal),
    enabled: hash !== '',
    // a tx that is not indexed yet may appear within seconds
    refetchInterval: (q) => (q.state.data ? false : 3_000),
  });
}

/** Messages of an indexed tx decoded from its raw bytes, with token symbols resolved. */
export function useDecodedTx(tx: TxSummary | null | undefined) {
  const { api, client } = useDegen();
  return useQuery({
    queryKey: ['scan', 'decoded', tx?.hash],
    enabled: !!tx,
    staleTime: FOREVER,
    queryFn: async ({ signal }) => {
      if (!tx) return null;
      const view = await rawTx(client, tx.height, tx.hash, signal);
      if (!view) return null;
      const tas = referencedTokens(view.messages);
      const tokens = new Map<string, TokenInfo>();
      await mapLimit(tas, 4, async (ta) => {
        try {
          const t = await api.token(ta, signal);
          tokens.set(ta, { symbol: t.symbol, decimals: t.decimals });
        } catch {
          // a collection address or an unknown token: shown in base units
        }
      });
      return { view, msgs: decodeAll(view.messages, tokens) };
    },
  });
}

export function useTxList(address?: string) {
  const { api } = useDegen();
  const q = useInfiniteQuery({
    queryKey: ['scan', 'txs', address ?? 'all'],
    queryFn: ({ pageParam, signal }) => api.txs({ address, cursor: pageParam, limit: 50 }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const items = useMemo(() => (q.data?.pages ?? []).flatMap((p) => p.items), [q.data]);
  return { ...q, items };
}

export function useBlockList() {
  const { api } = useDegen();
  const q = useInfiniteQuery({
    queryKey: ['scan', 'blocks', 'list'],
    queryFn: ({ pageParam, signal }) => api.blocks({ cursor: pageParam, limit: 50 }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const items = useMemo(() => (q.data?.pages ?? []).flatMap((p) => p.items), [q.data]);
  return { ...q, items };
}

export function useActivityList(address: string, kind?: ActivityKind) {
  const { api } = useDegen();
  const q = useInfiniteQuery({
    queryKey: ['scan', 'activity', address, kind ?? 'all'],
    queryFn: ({ pageParam, signal }) =>
      api.activity(address, { kind, cursor: pageParam, limit: 50 }, signal),
    enabled: address !== '',
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const items = useMemo<Activity[]>(() => (q.data?.pages ?? []).flatMap((p) => p.items), [q.data]);
  return { ...q, items };
}

export function usePortfolioOf(address: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'portfolio', address],
    queryFn: ({ signal }) => api.portfolio(address, signal),
    enabled: address !== '',
  });
}

export function useWalletMeta(address: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'meta', address],
    queryFn: ({ signal }) => api.walletMeta(address, signal),
    enabled: address !== '',
  });
}

export function useNftsOf(address: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'nfts', address],
    queryFn: ({ signal }) => api.walletNfts(address, { limit: 50 }, signal),
    enabled: address !== '',
  });
}

export function useNamesOf(address: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'names-of', address],
    queryFn: ({ signal }) => api.namesByOwner(address, signal),
    enabled: address !== '',
  });
}

export function useNameRecord(name: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'name', name],
    queryFn: ({ signal }) => api.name(name, signal),
    enabled: name !== '',
  });
}

export function useValidatorList() {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'validators'],
    queryFn: ({ signal }) => api.validators(signal),
    refetchInterval: 30_000,
  });
}

export function useTokenHolders(ta: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'holders', ta],
    queryFn: ({ signal }) => api.holders(ta, 100, signal),
    enabled: ta !== '',
  });
}

export function useTokenTrades(ta: string) {
  const { api } = useDegen();
  const q = useInfiniteQuery({
    queryKey: ['scan', 'trades', ta],
    queryFn: ({ pageParam, signal }) => api.trades(ta, { cursor: pageParam, limit: 50 }, signal),
    enabled: ta !== '',
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const items = useMemo(() => (q.data?.pages ?? []).flatMap((p) => p.items), [q.data]);
  return { ...q, items };
}

export function usePoolOf(id: number) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'pool', id],
    queryFn: ({ signal }) => api.pool(id, signal),
    enabled: id > 0,
  });
}

export function useCollectionOf(address: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'collection', address],
    queryFn: ({ signal }) => api.nftCollection(address, signal),
    enabled: address !== '',
    retry: false,
  });
}

export function useSearch(q: string) {
  const { api } = useDegen();
  return useQuery({
    queryKey: ['scan', 'search', q],
    queryFn: ({ signal }) => api.search(q, signal),
    enabled: q.trim().length > 0,
  });
}

// ---------------------------------------------------------------- chain-side

export function useProposals() {
  const { client } = useDegen();
  return useQuery({
    queryKey: ['scan', 'proposals'],
    queryFn: ({ signal }) => proposals(client, signal),
  });
}

export function useProposal(id: string) {
  const { client } = useDegen();
  const p = useQuery({
    queryKey: ['scan', 'proposal', id],
    queryFn: ({ signal }) => proposal(client, id, signal),
    enabled: id !== '',
  });
  const voting = p.data?.status === 'PROPOSAL_STATUS_VOTING_PERIOD';
  const tally = useQuery({
    queryKey: ['scan', 'tally', id],
    queryFn: ({ signal }) => proposalTally(client, id, signal),
    enabled: voting,
    refetchInterval: voting ? 15_000 : false,
  });
  return { proposal: p, tally };
}

export const UPTIME_BLOCKS = 100;

/** Validator details from the chain and its signed / missed map of the last 100 blocks. */
export function useValidatorChain(operator: string, latestHeight: number | null) {
  const { client, network } = useDegen();
  const v = useQuery({
    queryKey: ['scan', 'validator', operator],
    queryFn: ({ signal }) => stakingValidator(client, operator, signal),
  });
  const pubkey = v.data?.consensus_pubkey?.key ?? null;
  const ids = useQuery({
    queryKey: ['scan', 'cons', pubkey],
    enabled: !!pubkey,
    staleTime: FOREVER,
    queryFn: () => consensusIds(pubkey ?? ''),
  });
  const cons = ids.data ?? null;
  const signing = useQuery({
    queryKey: ['scan', 'signing', cons?.bech32],
    enabled: !!cons,
    queryFn: async ({ signal }) => {
      const [info, window] = await Promise.all([
        signingInfo(client, cons?.bech32 ?? '', signal),
        slashingWindow(client, signal),
      ]);
      return { info, window };
    },
  });
  // Commits are immutable: one query per height, shared across validator pages.
  const top = latestHeight ? latestHeight - 1 : null;
  const uptime = useQuery({
    queryKey: ['scan', 'uptime', cons?.hex, top],
    enabled: !!cons && !!top,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      if (!cons || !top) return [];
      const heights = Array.from({ length: UPTIME_BLOCKS }, (_, i) => top - i).filter((h) => h > 1);
      return mapLimit(heights, 6, async (h) => {
        const set = await commitSigners(network.rpc, h, signal);
        return { height: h, signed: set.has(cons.hex) };
      });
    },
  });
  return { validator: v, ids, signing, uptime };
}
