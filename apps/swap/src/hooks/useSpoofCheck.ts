/**
 * "Not the verified {SYMBOL}" for one token (P10 §2): looks up tokens with the same (folded)
 * symbol through the indexer search, loads them and checks whether a verified one lives at
 * another address. The native coin always counts as verified.
 */
import { useQuery } from '@tanstack/react-query';
import { useDegen } from '@degen/react';
import { cleanText } from '@degen/sdk';
import { asciiSearchTerm, foldSymbol, spoofWarning, type SpoofSubject } from '../lib/spoof.ts';
import { NATIVE_TOKEN, type SwapToken } from '../lib/tokens.ts';

const MAX_CANDIDATES = 8;

export function useSpoofCheck(token: SwapToken | null): string | null {
  const { api } = useDegen();
  const subject: SpoofSubject | null =
    token && !token.verified && token.ta
      ? { denom: token.denom, symbol: token.symbol, verified: token.verified }
      : null;
  const query = useQuery({
    queryKey: ['swap', 'spoof', subject?.denom ?? '', subject ? foldSymbol(subject.symbol) : ''],
    enabled: !!subject,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const s = subject as SpoofSubject;
      const local = spoofWarning(s, [NATIVE_TOKEN]);
      if (local) return local;
      const terms = [...new Set([cleanText(s.symbol, 20), asciiSearchTerm(s.symbol)])].filter(
        (t) => t.length > 0,
      );
      const results = (await Promise.all(terms.map((t) => api.search(t, signal)))).flat();
      const target = foldSymbol(s.symbol);
      const tas = [
        ...new Set(
          results
            .filter(
              (r) => r.kind === 'token' && r.id !== token?.ta && foldSymbol(r.label) === target,
            )
            .map((r) => r.id),
        ),
      ].slice(0, MAX_CANDIDATES);
      const candidates = await Promise.all(
        tas.map((ta) => api.token(ta, signal).catch(() => null)),
      );
      return spoofWarning(
        s,
        candidates.filter((c): c is NonNullable<typeof c> => c !== null),
      );
    },
  });
  return subject ? (query.data ?? null) : null;
}
