/**
 * Names data: the chain is the source of truth for records, status, prices and ownership (x/names
 * REST through `DegenClient`); the indexer serves the owner's NFTs for the avatar picker.
 */
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { degenKeys, useDegen } from '@degen/react';
import { namesV1 } from '@degen/proto-ts';
import type { Address } from '@degen/types';
import { useCallback } from 'react';
import { durationMs, tsToMs } from './time.ts';

export const namesKeys = {
  all: ['names'] as const,
  params: () => ['names', 'params'] as const,
  record: (name: string) => ['names', 'record', name] as const,
  price: (name: string, years: number) => ['names', 'price', name, years] as const,
  owned: (owner: string) => ['names', 'owned', owner] as const,
  nfts: (owner: string) => ['names', 'nfts', owner] as const,
  nft: (collection: string, id: string) => ['names', 'nft', collection, id] as const,
};

export const NameStatus = namesV1.NameStatus;

export interface NamesParams {
  priceLen3: string;
  priceLen4: string;
  priceLen5Plus: string;
  maxYears: number;
  gracePeriodMs: number;
}

export function useNamesParams() {
  const { client } = useDegen();
  return useQuery({
    queryKey: namesKeys.params(),
    queryFn: async (): Promise<NamesParams> => {
      const p = await client.getNamesParams();
      return {
        priceLen3: p.priceLen3,
        priceLen4: p.priceLen4,
        priceLen5Plus: p.priceLen5Plus,
        maxYears: p.maxYears,
        gracePeriodMs: durationMs(p.gracePeriod) ?? 0,
      };
    },
    staleTime: 5 * 60_000,
  });
}

export interface NameView {
  name: string;
  owner: string;
  status: namesV1.NameStatus;
  expiresAt: number;
  /** owner's primary name is this one */
  primary: boolean;
  records: namesV1.Records;
  avatarVerified: boolean;
  /** the resolving address (ACTIVE only) */
  address: string | null;
}

export function toNameView(
  r: namesV1.QueryResolveResponse | namesV1.OwnedName,
  avatarVerified = false,
): NameView | null {
  const rec = r.record;
  if (!rec) return null;
  return {
    name: rec.name,
    owner: rec.owner,
    status: r.status,
    expiresAt: tsToMs(rec.expiresAt) ?? 0,
    primary: rec.primaryFor !== '' && rec.primaryFor === rec.owner,
    records: rec.records ?? { avatar: '', x: '', telegram: '', website: '', text: '' },
    avatarVerified: 'avatarVerified' in r ? r.avatarVerified : avatarVerified,
    address: 'address' in r && r.address ? r.address : null,
  };
}

/** null = the name is free (never registered or past grace). */
export function useNameRecord(name: string | null) {
  const { client } = useDegen();
  return useQuery({
    queryKey: namesKeys.record(name ?? ''),
    queryFn: async () => {
      const r = await client.resolveName(name as string);
      return r ? toNameView(r) : null;
    },
    enabled: name !== null,
    staleTime: 10_000,
  });
}

export function usePrice(name: string | null, years: number) {
  const { client } = useDegen();
  return useQuery({
    queryKey: namesKeys.price(name ?? '', years),
    queryFn: () => client.namePrice(name as string, years),
    enabled: name !== null && years >= 1,
    staleTime: 30_000,
  });
}

/** Prices of several names for the same term (bulk renew); sums stay in BigInt. */
export function usePrices(names: readonly string[], years: number) {
  const { client } = useDegen();
  return useQueries({
    queries: names.map((n) => ({
      queryKey: namesKeys.price(n, years),
      queryFn: () => client.namePrice(n, years),
      staleTime: 30_000,
    })),
  });
}

export function useOwnedNames(owner: Address | null) {
  const { client } = useDegen();
  return useQuery({
    queryKey: namesKeys.owned(owner ?? ''),
    queryFn: async () => {
      const list = await client.namesByOwner(owner as Address);
      return list.map((n) => toNameView(n)).filter((n): n is NameView => n !== null);
    },
    enabled: owner !== null,
    staleTime: 10_000,
  });
}

export function useWalletNfts(owner: Address | null, enabled = true) {
  const { api } = useDegen();
  return useQuery({
    queryKey: namesKeys.nfts(owner ?? ''),
    queryFn: ({ signal }) => api.walletNfts(owner as Address, { limit: 100 }, signal),
    enabled: owner !== null && enabled,
    staleTime: 30_000,
  });
}

export function useNftItem(ref: { collection: string; id: string } | null) {
  const { api } = useDegen();
  return useQuery({
    queryKey: namesKeys.nft(ref?.collection ?? '', ref?.id ?? ''),
    queryFn: ({ signal }) => api.nftItem(ref?.collection as string, ref?.id as string, signal),
    enabled: ref !== null,
    staleTime: 60_000,
  });
}

/** The indexer trails the chain by a block or two (P06). */
export const INDEXER_CATCH_UP_MS = 3_000;

/** After a names tx: drop cached records, prices, owner lists and resolver entries. */
export function useInvalidateNames() {
  const qc = useQueryClient();
  const { names } = useDegen();
  return useCallback(
    (touched: { names?: string[]; addresses?: string[] }) => {
      const run = () => {
        for (const n of touched.names ?? []) names.invalidate(n);
        for (const a of touched.addresses ?? []) names.invalidate(a);
        void qc.invalidateQueries({ queryKey: namesKeys.all });
        void qc.invalidateQueries({ queryKey: [...degenKeys.all, 'name'] });
        void qc.invalidateQueries({ queryKey: [...degenKeys.all, 'resolve'] });
      };
      run();
      // The resolver asks the indexer first; give it a few blocks to catch up, then refresh again.
      setTimeout(run, INDEXER_CATCH_UP_MS);
    },
    [qc, names],
  );
}
