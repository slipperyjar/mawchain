import { useQuery } from '@tanstack/react-query';
import { normalizeName } from '@degen/sdk';
import type { Address } from '@degen/types';
import { useDegen } from '../context.tsx';
import { degenKeys } from '../keys.ts';

/** Primary name of an address (`anon`, display with `formatName`), cached 60 s. */
export function useName(address: Address | null | undefined) {
  const { names } = useDegen();
  const query = useQuery({
    queryKey: degenKeys.name(address ?? ''),
    queryFn: () => names.reverse(address as Address),
    enabled: !!address,
    staleTime: 60_000,
  });
  return { ...query, name: query.data ?? null };
}

/** Address of `anon.degen` (or `anon`); null for unknown, expired or invalid names. */
export function useResolve(input: string | null | undefined) {
  const { names } = useDegen();
  const name = input ? normalizeName(input) : null;
  const query = useQuery({
    queryKey: degenKeys.resolve(name ?? ''),
    queryFn: () => names.resolve(name as string),
    enabled: !!name,
    staleTime: 60_000,
  });
  return { ...query, name, address: query.data ?? null, isValid: name !== null };
}
