/**
 * Token page data that the shared hooks do not cover: the on-chain token record (for the metadata
 * admin) and token profile writes.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDegen } from '@degen/react';
import type { TokenAddress, TokenProfile } from '@degen/types';
import { screenerKeys } from './keys';

/** x/token record (01 §5): `metadataAdmin` is empty once renounced. */
export function useChainToken(ta: TokenAddress | null) {
  const { client } = useDegen();
  return useQuery({
    queryKey: ['screener', 'chain-token', ta ?? ''],
    queryFn: async () => {
      const t = await client.getToken(ta as string);
      return t ? { creator: t.creator, metadataAdmin: t.metadataAdmin || null } : null;
    },
    enabled: !!ta,
    staleTime: 60_000,
  });
}

export function useSaveProfile(ta: TokenAddress) {
  const { api } = useDegen();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { banner: string | null; links: TokenProfile['links'] }) =>
      api.putTokenProfile(ta, body),
    onSuccess: (p) => qc.setQueryData(screenerKeys.profile(ta), p),
  });
}

export function useUploadBanner() {
  const { api } = useDegen();
  return useMutation({
    mutationFn: (file: File) => api.uploadMedia(file, file.name || 'banner', 'banner'),
  });
}
