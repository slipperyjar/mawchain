import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Quote, QuoteParams } from '@degen/sdk';
import { useDegen, useWalletState } from '../context.tsx';
import { degenKeys } from '../keys.ts';
import { useDebounced } from '../useDebounced.ts';

export const QUOTE_DEBOUNCE_MS = 250;

type QuoteInput = Omit<QuoteParams, 'amount' | 'sender'> & {
  amount: string | bigint;
  sender?: string;
};

const sameInput = (a: QuoteInput | null, b: QuoteInput | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.denomIn === b.denomIn &&
    a.denomOut === b.denomOut &&
    String(a.amount) === String(b.amount) &&
    a.side === b.side &&
    a.slippageBps === b.slippageBps &&
    a.sender === b.sender);

/**
 * Router quote for the swap/trade forms: debounced 250 ms while the user types; a stale request is
 * cancelled by its key change and never overwrites a newer one. `null` (or amount 0) means no quote.
 * The quote refreshes every 10 s, since pool and curve state move. `msgs` are ready for useSendTx
 * when a wallet is connected (or `sender` is set).
 */
export function useQuote(params: QuoteInput | null) {
  const { router } = useDegen();
  const wallet = useWalletState();
  const input =
    params && BigInt(params.amount || 0) > 0n
      ? { ...params, sender: params.sender ?? wallet.account?.address }
      : null;
  const [debounced, debouncing] = useDebounced<QuoteInput | null>(
    input,
    QUOTE_DEBOUNCE_MS,
    sameInput,
  );
  const keyParams = debounced ? { ...debounced, amount: String(debounced.amount) } : null;
  const query = useQuery<Quote>({
    queryKey: degenKeys.quote(
      keyParams ?? { denomIn: '', denomOut: '', amount: '0', side: 'exactIn', slippageBps: 0 },
    ),
    queryFn: () =>
      router.quote({
        ...(debounced as QuoteInput),
        amount: BigInt((debounced as QuoteInput).amount),
      }),
    enabled: !!debounced,
    placeholderData: keepPreviousData,
    staleTime: 5_000,
    refetchInterval: 10_000,
    retry: false,
  });
  return { ...query, quote: input ? (query.data ?? null) : null, isDebouncing: debouncing };
}
