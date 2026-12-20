/**
 * Built-in Swap (P08 §2.5): a mini form over `@degen/sdk/router` (curve or AMM, chosen by the
 * router) with a deep link into the full Swap app.
 */
import { useMemo, useState } from 'react';
import { useSearch } from '@tanstack/react-router';
import { ArrowDownUp, ExternalLink } from 'lucide-react';
import { DENOM } from '@degen/config';
import { useBalances, useQuote } from '@degen/react';
import { addressKind, denomFromTA } from '@degen/sdk';
import {
  Button,
  IconButton,
  Input,
  NotchedCard,
  SegmentedControl,
  Select,
  amountToInput,
  createLinks,
  formatBps,
  parseAmountInput,
  sanitizeAmountTyping,
} from '@degen/ui';
import { Notice, ScreenHeader } from '../components.tsx';
import { errorText, useAccount, usePlatform, useView } from '../context.tsx';
import { FlowSteps, useTxFlow } from '../flow.tsx';
import { Num, useDenomMetas } from '../format.tsx';
import { MAX_SEND_FEE_RESERVE } from './send.tsx';

const SLIPPAGE = ['50', '100', '300'] as const;
type Slippage = (typeof SLIPPAGE)[number];

export interface SwapSearch {
  in?: string;
  out?: string;
  amount?: string;
}

/** A TA or a denom typed by the user → denom. */
function toDenom(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (addressKind(s) === 'ta') return denomFromTA(s);
  return /^[a-zA-Z][a-zA-Z0-9/:._-]{1,127}$/.test(s) ? s : null;
}

export function Swap() {
  const account = useAccount();
  const view = useView();
  const platform = usePlatform();
  const search = useSearch({ strict: false }) as SwapSearch;
  const flow = useTxFlow();
  const address = account?.address ?? null;
  const { balances } = useBalances(address);
  const [denomIn, setDenomIn] = useState(search.in ?? DENOM.base);
  const [denomOut, setDenomOut] = useState(search.out ?? '');
  const [outInput, setOutInput] = useState(search.out ?? '');
  const [amount, setAmount] = useState(
    search.amount ? sanitizeAmountTyping(search.amount, 18) : '',
  );
  const [slippage, setSlippage] = useState<Slippage>('100');

  const held = useMemo(() => {
    const list = [DENOM.base, ...balances.map((b) => b.denom).filter((d) => d !== DENOM.base)];
    for (const d of [denomIn, denomOut]) if (d && !list.includes(d)) list.push(d);
    return list;
  }, [balances, denomIn, denomOut]);
  const metas = useDenomMetas(held);
  const metaOf = (d: string) => metas[held.indexOf(d)] ?? null;
  const inMeta = metaOf(denomIn);
  const outMeta = denomOut ? metaOf(denomOut) : null;
  const balance = BigInt(balances.find((b) => b.denom === denomIn)?.amount ?? '0');
  const reserve = denomIn === DENOM.base ? MAX_SEND_FEE_RESERVE : 0n;
  const available = balance > reserve ? balance - reserve : 0n;
  const parsed = inMeta && !inMeta.pending ? parseAmountInput(amount, inMeta.decimals) : null;
  const tooMuch = parsed !== null && parsed > available;

  const { quote, isFetching, error } = useQuote(
    denomOut && denomOut !== denomIn && parsed && parsed > 0n && address
      ? {
          denomIn,
          denomOut,
          amount: parsed,
          side: 'exactIn',
          slippageBps: Number(slippage),
          sender: address,
        }
      : null,
  );
  const links = createLinks(view.network.env);

  if (!account) return null;

  const flip = () => {
    if (!denomOut) return;
    setDenomIn(denomOut);
    setDenomOut(denomIn);
    setOutInput(denomIn);
    setAmount('');
  };

  return (
    <div className="wl-stack" data-testid="swap">
      <ScreenHeader
        mark="Trade on chain"
        title="Swap"
        action={
          <Button
            variant="ghost"
            size="sm"
            iconEnd={<ExternalLink size={14} strokeWidth={1.5} />}
            onClick={() =>
              platform.openUrl(
                links.swap.home({
                  in: denomIn,
                  out: denomOut || undefined,
                  amount: amount || undefined,
                }),
              )
            }
          >
            Full Swap
          </Button>
        }
      />
      <FlowSteps flow={flow} confirmLabel="Swap">
        <form
          className="wl-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (quote && !tooMuch) void flow.prepare(quote.msgs);
          }}
        >
          <Select
            label="You pay"
            value={denomIn}
            onChange={(e) => {
              setDenomIn(e.target.value);
              setAmount('');
            }}
            options={metas.map((m) => ({ value: m.denom, label: m.symbol }))}
          />
          <Input
            label="Amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) =>
              setAmount(sanitizeAmountTyping(e.target.value, inMeta?.decimals ?? 18))
            }
            placeholder="0"
            mono
            error={tooMuch ? 'Not enough balance' : undefined}
            aside={
              <span className="wl-muted">
                Available{' '}
                <Num
                  value={available}
                  decimals={inMeta?.decimals ?? 0}
                  symbol={inMeta?.symbol ?? null}
                />
              </span>
            }
            suffix={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!inMeta || inMeta.pending || available === 0n}
                onClick={() => inMeta && setAmount(amountToInput(available, inMeta.decimals))}
              >
                MAX
              </Button>
            }
          />
          <div className="wl-center">
            <IconButton label="Flip tokens" onClick={flip} disabled={!denomOut}>
              <ArrowDownUp size={16} strokeWidth={1.5} />
            </IconButton>
          </div>
          <Input
            label="You get (token address or denom)"
            value={outInput}
            onChange={(e) => {
              setOutInput(e.target.value);
              setDenomOut(toDenom(e.target.value) ?? '');
            }}
            placeholder={DENOM.base}
            autoComplete="off"
            spellCheck={false}
            mono
            error={
              outInput && !denomOut
                ? 'Enter a token address or denom'
                : denomOut && denomOut === denomIn
                  ? 'Pick two different tokens'
                  : undefined
            }
            hint={outMeta && !outMeta.pending ? `Token: ${outMeta.symbol}` : undefined}
          />
          <SegmentedControl<Slippage>
            label="Slippage"
            value={slippage}
            onChange={setSlippage}
            size="sm"
            options={SLIPPAGE.map((s) => ({ value: s, label: formatBps(Number(s), 1) }))}
          />
          {error && (
            <Notice tone="warn" title="No quote">
              {errorText(error)}
            </Notice>
          )}
          {quote && outMeta && (
            <NotchedCard title="Quote" data-testid="swap-quote">
              <dl className="dg-kv">
                <div className="dg-kv__row">
                  <dt>Route</dt>
                  <dd>
                    {quote.venue === 'curve'
                      ? 'Bonding curve'
                      : `Pool, ${quote.route.length} hop${quote.route.length > 1 ? 's' : ''}`}
                  </dd>
                </div>
                <div className="dg-kv__row">
                  <dt>Expected</dt>
                  <dd>
                    <Num
                      value={quote.expectedOut}
                      decimals={outMeta.decimals}
                      symbol={outMeta.symbol}
                    />
                  </dd>
                </div>
                <div className="dg-kv__row">
                  <dt>Minimum</dt>
                  <dd>
                    <Num value={quote.minOut} decimals={outMeta.decimals} symbol={outMeta.symbol} />
                  </dd>
                </div>
                <div className="dg-kv__row">
                  <dt>Price impact</dt>
                  <dd className={quote.priceImpactBps > 500 ? 'dg-tone--down' : undefined}>
                    {formatBps(quote.priceImpactBps, 2)}
                  </dd>
                </div>
              </dl>
              {quote.priceImpactBps > 500 && (
                <Notice tone="warn" title="High price impact">
                  You get much less than the current price.
                </Notice>
              )}
            </NotchedCard>
          )}
          <Button
            type="submit"
            variant="primary"
            block
            disabled={!quote || tooMuch || isFetching}
            loading={flow.state.step === 'preparing'}
          >
            Review swap
          </Button>
        </form>
      </FlowSteps>
    </div>
  );
}
