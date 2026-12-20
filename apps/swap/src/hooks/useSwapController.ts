/**
 * The swap form's brain (P10 §3): typed amount → debounced router quote (curve or best pool
 * route) → button state → pre-sign re-check → send with the `swap` memo → toast.
 *
 * Live behaviour:
 * - the quote refreshes every 10 s (useQuote) and, throttled to once a second, whenever the pair
 *   trades (`trades:{ta}`) or a pool of the route changes (`pool:{id}`);
 * - when a coin of the pair graduates (its curve completes over `token:{ta}`, or a send fails with
 *   `ErrCurveComplete`) the quote is recomputed and moves to the pool, with the toast
 *   "Coin graduated — now trading on pool #id".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { degenKeys, useBalance, useChannel, useQuote, useSendTx, useWallet } from '@degen/react';
import { DEFAULT_GAS, TxError, feeForGas, gasKeyOf, taFromDenom, type Quote } from '@degen/sdk';
import { DENOM } from '@degen/config';
import { formatAmount, parseAmountInput, toast, txToast } from '@degen/ui';
import { humanizeError, quoteErrorCode, txErrorName } from '../lib/errors.ts';
import { recheckQuote } from '../lib/recheck.ts';
import { useSwapSettings } from '../lib/settings.ts';
import {
  FEE_RESERVE,
  fitAmount,
  swapButtonState,
  type QuotePhase,
  type SwapButtonState,
  type TxPhase,
} from '../lib/swap-state.ts';
import { displaySymbol, type SwapToken } from '../lib/tokens.ts';
import { useRecheckSource } from './chain.ts';
import { useTokenMeta, type TokenMeta } from './useTokenMeta.ts';

const REFRESH_THROTTLE_MS = 1_000;
const FALLBACK_GAS = 200_000;

export interface SwapControllerArgs {
  denomIn: string | null;
  denomOut: string | null;
  /** display string the user typed into the editable side */
  typed: string;
  setTyped: (v: string) => void;
}

export interface SwapController {
  tokenIn: TokenMeta;
  tokenOut: TokenMeta;
  mode: 'exactIn' | 'exactOut';
  slippageBps: number;
  amount: bigint | null;
  quote: Quote | null;
  /** the shown quote belongs to the current input (not a placeholder of the previous one) */
  quoteCurrent: boolean;
  quotePhase: QuotePhase;
  quoteError: string | null;
  balanceIn: bigint | null;
  balanceOut: bigint | null;
  /** MAX for the input side: the balance, minus the DEGEN fee reserve when selling DEGEN */
  maxIn: bigint | null;
  gasFee: bigint | null;
  impactConfirmed: boolean;
  setImpactConfirmed: (v: boolean) => void;
  stale: boolean;
  button: SwapButtonState;
  /** runs the button's action: connect is handled by the page */
  submit: () => Promise<void>;
  review: () => void;
  retry: () => void;
}

/** Calls `fn` at most once per `ms` (trailing call kept). */
function useThrottled(fn: () => void, ms: number): () => void {
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return useCallback(() => {
    const wait = last.current + ms - Date.now();
    if (wait <= 0) {
      last.current = Date.now();
      fnRef.current();
      return;
    }
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      last.current = Date.now();
      fnRef.current();
    }, wait);
  }, [ms]);
}

const big = (v: string | null | undefined): bigint | null =>
  v === null || v === undefined ? null : BigInt(v);

export function useSwapController({
  denomIn,
  denomOut,
  typed,
  setTyped,
}: SwapControllerArgs): SwapController {
  const qc = useQueryClient();
  const wallet = useWallet();
  const { slippageBps, mode } = useSwapSettings();
  const tokenIn = useTokenMeta(denomIn);
  const tokenOut = useTokenMeta(denomOut);
  const source = useRecheckSource();
  const sendTx = useSendTx();

  const typedDecimals = (mode === 'exactIn' ? tokenIn.token : tokenOut.token)?.decimals ?? null;
  const amount = typedDecimals === null ? null : parseAmountInput(typed, typedDecimals);

  // The typed side changed token (flip, pick, link): keep the amount parseable for it.
  useEffect(() => {
    if (typedDecimals === null) return;
    const fitted = fitAmount(typed, typedDecimals);
    if (fitted !== typed) setTyped(fitted);
  }, [typed, typedDecimals, setTyped]);
  const canQuote =
    !!denomIn && !!denomOut && denomIn !== denomOut && amount !== null && amount > 0n;

  const q = useQuote(
    canQuote
      ? {
          denomIn: denomIn as string,
          denomOut: denomOut as string,
          amount: amount as bigint,
          side: mode,
          slippageBps,
        }
      : null,
  );
  const quote = q.quote;
  const quoteCurrent = !!quote && !q.isDebouncing && !q.isPlaceholderData;

  // --------------------------------------------------------------- live refresh
  const refresh = useThrottled(() => {
    void qc.invalidateQueries({ queryKey: [...degenKeys.all, 'quote'] });
  }, REFRESH_THROTTLE_MS);
  const taIn = denomIn ? taFromDenom(denomIn) : null;
  const taOut = denomOut ? taFromDenom(denomOut) : null;
  const pools = (quote?.route ?? []).map((h) => h.poolId).filter((id): id is number => id !== null);
  useChannel(canQuote && taIn ? `trades:${taIn}` : null, refresh);
  useChannel(canQuote && taOut ? `trades:${taOut}` : null, refresh);
  useChannel(canQuote && pools[0] ? `pool:${pools[0]}` : null, refresh);
  useChannel(canQuote && pools[1] ? `pool:${pools[1]}` : null, refresh);
  useChannel(canQuote && pools[2] ? `pool:${pools[2]}` : null, refresh);

  // --------------------------------------------------------------- graduation
  const completeIn = tokenIn.stats?.curve?.complete === true;
  const completeOut = tokenOut.stats?.curve?.complete === true;
  useEffect(() => {
    if (quote?.venue === 'curve' && (completeIn || completeOut)) void q.refetch();
    // re-quote only when a curve flips to complete
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completeIn, completeOut]);

  const pairKey = `${denomIn ?? ''}|${denomOut ?? ''}`;
  const lastVenue = useRef<{ key: string; venue: Quote['venue'] } | null>(null);
  useEffect(() => {
    if (!quote || !quoteCurrent) return;
    const prev = lastVenue.current;
    if (prev && prev.key === pairKey && prev.venue === 'curve' && quote.venue === 'amm') {
      const poolId = quote.route.find((h) => h.poolId !== null)?.poolId;
      toast({
        kind: 'info',
        title: `Coin graduated — now trading on pool #${poolId ?? '?'}`,
        mark: '[ GRADUATED ]',
      });
    }
    lastVenue.current = { key: pairKey, venue: quote.venue };
  }, [quote, quoteCurrent, pairKey]);

  // --------------------------------------------------------------- balances
  const balIn = useBalance(denomIn ?? undefined);
  const balOut = useBalance(denomOut ?? undefined);
  const balNative = useBalance(DENOM.base);
  const connected = wallet.status === 'connected';
  const balanceIn = connected && denomIn ? big(balIn.balance) : null;
  const balanceOut = connected && denomOut ? big(balOut.balance) : null;
  const balanceNative = connected ? big(balNative.balance) : null;
  const maxIn = useMemo(() => {
    if (balanceIn === null) return null;
    if (denomIn !== DENOM.base) return balanceIn;
    const m = balanceIn - FEE_RESERVE;
    return m > 0n ? m : 0n;
  }, [balanceIn, denomIn]);

  // --------------------------------------------------------------- confirmations
  const [impactConfirmed, setImpactConfirmed] = useState(false);
  const [stale, setStale] = useState(false);
  const [phase, setPhase] = useState<TxPhase>('idle');
  const inputKey = `${pairKey}|${mode}|${amount ?? ''}|${slippageBps}`;
  useEffect(() => {
    setImpactConfirmed(false);
    setStale(false);
  }, [inputKey]);
  useEffect(() => setStale(false), [q.dataUpdatedAt]);

  let quotePhase: QuotePhase;
  if (!canQuote) quotePhase = { phase: 'idle' };
  else if (q.isDebouncing || (q.isFetching && !quoteCurrent)) quotePhase = { phase: 'loading' };
  else if (q.status === 'error' && !quoteCurrent)
    quotePhase = {
      phase: 'error',
      code: quoteErrorCode(q.error),
      message: humanizeError(q.error).title,
    };
  else if (quote && quoteCurrent)
    quotePhase = {
      phase: 'ready',
      amountIn: BigInt(quote.amountIn),
      maxIn: BigInt(quote.maxIn),
      priceImpactBps: quote.priceImpactBps,
    };
  else quotePhase = { phase: 'loading' };

  const button = swapButtonState({
    connected,
    connecting: wallet.status === 'connecting',
    denomIn,
    denomOut,
    symbolIn: displaySymbol(tokenIn.token),
    side: mode,
    amount,
    balanceIn,
    balanceNative,
    quote: quotePhase,
    impactConfirmed,
    stale,
    tx: phase,
  });

  const gasFee = useMemo(() => {
    if (!quote) return null;
    const gas = DEFAULT_GAS[gasKeyOf(quote.msgs, quote.gasHint)] ?? FALLBACK_GAS;
    return BigInt(feeForGas(gas).amount[0]?.amount ?? '0');
  }, [quote]);

  // --------------------------------------------------------------- actions
  const describe = (qt: Quote, inTok: SwapToken | null, outTok: SwapToken | null) =>
    `${formatAmount(qt.amountIn, inTok?.decimals ?? 0)} ${displaySymbol(inTok)} → ${formatAmount(
      qt.expectedOut,
      outTok?.decimals ?? 0,
    )} ${displaySymbol(outTok)}`;

  const submit = async () => {
    if (!quote || !quoteCurrent || button.kind !== 'swap') return;
    const sent = quote;
    setPhase('checking');
    try {
      const check = await recheckQuote(source, sent);
      if (!check.ok) {
        setStale(true);
        if (check.reason !== 'moved') void q.refetch();
        setPhase('idle');
        return;
      }
    } catch (e) {
      const h = humanizeError(e);
      toast({ kind: 'error', title: h.title, description: h.hint || undefined });
      setPhase('idle');
      return;
    }
    setPhase('signing');
    const t = txToast.pending({ description: describe(sent, tokenIn.token, tokenOut.token) });
    try {
      const res = await sendTx.send(sent.msgs, {
        gasHint: sent.gasHint,
        onStatus: (s) =>
          setPhase(s === 'signing' ? 'signing' : s === 'broadcasting' ? 'broadcasting' : 'pending'),
      });
      t.confirmed({ height: res.height ?? 0, hash: res.txHash });
      setTyped('');
    } catch (e) {
      t.failed({ ...humanizeError(e), hash: e instanceof TxError ? e.txHash : null });
      const name = txErrorName(e);
      if (name === 'ErrCurveComplete' || name === 'ErrPoolNotFound' || name === 'ErrSlippage')
        void q.refetch();
    } finally {
      setPhase('idle');
    }
  };

  const review = () => {
    setStale(false);
    setImpactConfirmed(false);
    void q.refetch();
  };

  return {
    tokenIn,
    tokenOut,
    mode,
    slippageBps,
    amount,
    quote,
    quoteCurrent,
    quotePhase,
    quoteError: quotePhase.phase === 'error' ? quotePhase.message : null,
    balanceIn,
    balanceOut,
    maxIn,
    gasFee,
    impactConfirmed,
    setImpactConfirmed,
    stale,
    button,
    submit,
    review,
    retry: () => void q.refetch(),
  };
}
