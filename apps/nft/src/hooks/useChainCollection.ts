/**
 * The collection as the chain stores it (01 §10): creator settings the indexer does not expose
 * (proceeds, frozen metadata, admin mint, URIs) and the phases with their merkle roots, which the
 * mint page checks published allowlists against.
 */
import { useChannel, useDegen } from '@degen/react';
import { toHex } from '@degen/sdk';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { nftKeys } from './keys';

export interface ChainPhase {
  index: number;
  name: string;
  start: number;
  end: number | null;
  price: string;
  perWalletLimit: number;
  /** hex, '' for a public phase */
  merkleRoot: string;
}

export interface ChainCollection {
  address: string;
  creator: string;
  name: string;
  symbol: string;
  baseUri: string;
  placeholderUri: string;
  maxSupply: number;
  minted: number;
  royaltyBps: number;
  royaltyRecipient: string;
  transferable: boolean;
  adminMint: boolean;
  metadataFrozen: boolean;
  revealed: boolean;
  proceeds: string;
  phases: ChainPhase[];
  phaseMinted: number[];
}

const ms = (t: { seconds: string | bigint | number; nanos: number } | undefined): number | null =>
  t ? Number(t.seconds) * 1000 + Math.floor(t.nanos / 1_000_000) : null;

export function useChainCollection(address: string | null | undefined) {
  const { client } = useDegen();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: nftKeys.chainCollection(address ?? ''),
    enabled: !!address,
    queryFn: async (): Promise<ChainCollection | null> => {
      const r = await client.getCollection(address as string);
      const c = r?.collection;
      if (!r || !c) return null;
      return {
        address: c.address,
        creator: c.creator,
        name: c.name,
        symbol: c.symbol,
        baseUri: c.baseUri,
        placeholderUri: c.placeholderUri,
        maxSupply: c.maxSupply,
        minted: c.minted,
        royaltyBps: c.royaltyBps,
        royaltyRecipient: c.royaltyRecipient || c.creator,
        transferable: c.transferable,
        adminMint: c.adminMint,
        metadataFrozen: c.metadataFrozen,
        revealed: r.revealed,
        proceeds: c.proceeds || '0',
        phaseMinted: c.phaseMinted,
        phases: c.phases.map((p, index) => ({
          index,
          name: p.name,
          start: ms(p.startTime) ?? 0,
          end: ms(p.endTime),
          price: p.price || '0',
          perWalletLimit: p.perWalletLimit,
          merkleRoot: p.merkleRoot.length ? toHex(p.merkleRoot) : '',
        })),
      };
    },
  });
  useChannel(address ? `nft:${address}` : null, () => {
    if (address) void qc.invalidateQueries({ queryKey: nftKeys.chainCollection(address) });
  });
  return { ...q, chain: q.data ?? null };
}

/** How many NFTs `who` minted in a phase (the per-wallet limit counter). */
export function useMintedBy(collection: string, phase: number | null, who: string | null) {
  const { client } = useDegen();
  return useQuery({
    queryKey: nftKeys.mintedBy(collection, phase ?? -1, who ?? ''),
    enabled: phase !== null && !!who,
    queryFn: () => client.mintedBy(collection, phase as number, who as string),
  });
}
