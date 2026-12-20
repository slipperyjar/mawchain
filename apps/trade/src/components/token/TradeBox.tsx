/**
 * Terminal trade panel (P13 §3): Buy presets in DEGEN (4, from settings) and Sell presets in % of
 * the balance send at once from the selected trading wallet(s); a typed amount shows the router
 * preview (venue, out, impact, fees) before its button sends. "Sell initials" takes out what the
 * position cost. Slippage: curve and pool tolerances from settings. Results land in a toast, the
 * feed and the position.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Plus, SlidersHorizontal } from 'lucide-react';
import { DENOM } from '@degen/config';
import { denomFromTA } from '@degen/sdk';
import type { Address, TokenWithStats } from '@degen/types';
import {
  AmountInput,
  BoltIcon,
  Button,
  Select,
  Tabs,
  cleanText,
  cn,
  formatAmount,
  formatBps,
  parseAmountInput,
  sanitizeAmountTyping,
} from '@degen/ui';
import type { PositionState } from '../../lib/position';
import { BUY_PRESET_COUNT, isSellPreset, pctToBps } from '../../lib/presets';
import { slippageFor, useSettings } from '../../state/settings';
import { useUi } from '../../state/ui';
import { useTradeActions, type TradeToken } from '../../terminal/actions';
import { useSelectedAddresses, useTerminal, useTrading } from '../../terminal/context';
import { FEE_RESERVE } from '../../trade/engine';
import { useBalancesOf } from '../../data/balances';
import { HotWalletNote } from '../HotWalletNote';
import { quoteFees, usePreview } from './usePreview';

export interface TradeBoxProps {
  token: TokenWithStats;
  /** per trading wallet position in this token (cost basis for Sell initials) */
  positions: ReadonlyMap<Address, PositionState>;
  /** a trade of this token just landed: flash the panel */
  flash?: 'buy' | 'sell' | null;
  className?: string;
}

function WalletPicker() {
  const { wallets } = useTerminal();
  const st = useTrading();
  const openWallet = useUi((s) => s.openWallet);
  if (st.wallets.length <= 1) return null;
  return (
    <div className="flex items-end gap-2">
      <Select
        label="Trade from"
        wrapperClassName="flex-1"
        value={st.multi ? 'multi' : (st.activeId ?? '')}
        onChange={(e) => {
          if (e.target.value === 'multi') wallets.setMulti(true);
          else {
            wallets.setMulti(false);
            wallets.setActive(e.target.value);
          }
        }}
        options={[
          ...st.wallets.map((w) => ({ value: w.id, label: w.label })),
          { value: 'multi', label: `Multi (${st.multiIds.length || 1})` },
        ]}
      />
      {st.multi && (
        <Button size="sm" variant="ghost" onClick={() => openWallet({ kind: 'manage' })}>
          Pick
        </Button>
      )}
    </div>
  );
}

export function TradeBox({ token, positions, flash, className }: TradeBoxProps) {
  const st = useTrading();
  const terminal = useSettings((s) => s.terminal);
  const presetIdx = useSettings((s) => s.prefs.presetIdx);
  const setPrefs = useSettings((s) => s.setPrefs);
  const setUi = useUi((s) => s.set);
  const openWallet = useUi((s) => s.openWallet);
  const { source } = useTerminal();
  const { buy, buyBase, sell, sellInitials, prewarm } = useTradeActions();
  const selected = useSelectedAddresses();
  const balances = useBalancesOf(selected);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [pct, setPct] = useState('');

  const ta = token.ta ?? '';
  const symbol = cleanText(token.symbol, 12) || 'TOKEN';
  const tt: TradeToken = useMemo(
    () => ({ ta, symbol, decimals: token.decimals }),
    [ta, symbol, token.decimals],
  );
  const denom = denomFromTA(ta);

  useEffect(() => prewarm(ta), [ta, prewarm]);

  let quoteBal: bigint | null = 0n;
  let tokenBal: bigint | null = 0n;
  for (const a of selected) {
    const b = balances.get(a);
    const q = b?.of(DENOM.base) ?? null;
    const t = b?.of(denom) ?? null;
    quoteBal = quoteBal === null || q === null ? null : quoteBal + q;
    tokenBal = tokenBal === null || t === null ? null : tokenBal + t;
  }
  if (selected.length === 0) {
    quoteBal = null;
    tokenBal = null;
  }

  const buyAmount = parseAmountInput(amount, DENOM.exponent);
  const sellBps = isSellPreset(pct.trim()) ? pctToBps(pct.trim()) : null;
  const sellUnits =
    sellBps !== null && tokenBal !== null ? (tokenBal * BigInt(sellBps)) / 10_000n : null;
  const preview = usePreview(ta, side, side === 'buy' ? buyAmount : sellUnits, selected[0] ?? null);
  const venue = source.venueOf(ta) ?? (token.status === 'curve' ? 'curve' : 'amm');
  const slip = slippageFor(terminal, venue);
  const costs = useMemo(() => {
    const m = new Map<Address, bigint>();
    for (const a of selected) {
      const p = positions.get(a);
      if (p && p.balance > 0n && p.cost > 0n) m.set(a, p.cost);
    }
    return m;
  }, [positions, selected]);

  const flashRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = flashRef.current;
    if (!flash || !el) return;
    const cls = flash === 'buy' ? 'exec-flash-up' : 'exec-flash-down';
    el.classList.remove('exec-flash-up', 'exec-flash-down');
    void el.offsetWidth;
    el.classList.add(cls);
  }, [flash]);

  const locked = st.status !== 'unlocked';
  const lockCta =
    st.status === 'empty' ? (
      <Button
        variant="primary"
        block
        icon={<Plus size={14} strokeWidth={1.5} />}
        onClick={() => openWallet({ kind: 'manage' })}
      >
        Create trading wallet
      </Button>
    ) : (
      <Button
        variant="primary"
        block
        icon={<Lock size={14} strokeWidth={1.5} />}
        onClick={() => openWallet({ kind: 'manage' })}
      >
        Unlock trading wallets
      </Button>
    );

  return (
    <div
      ref={flashRef}
      className={cn('grid gap-gap border border-line bg-mud-900 p-3', className)}
      data-testid="trade-box"
    >
      <Tabs
        label="Trade side"
        fill
        variant="boxed"
        value={side}
        onChange={setSide}
        items={[
          { id: 'buy', label: 'Buy', tone: 'up' },
          { id: 'sell', label: 'Sell', tone: 'down' },
        ]}
      />
      <WalletPicker />
      {locked ? (
        <>
          {lockCta}
          <HotWalletNote />
        </>
      ) : side === 'buy' ? (
        <>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Buy presets">
            {terminal.presets.buy.slice(0, BUY_PRESET_COUNT).map((p, i) => (
              <Button
                key={i}
                variant="buy"
                size="md"
                className={cn(
                  'preset-btn dg-mono',
                  i === presetIdx && terminal.hotkeys && 'ring-1 ring-chem',
                )}
                icon={<BoltIcon size={12} />}
                aria-label={`Buy ${p} ${DENOM.display}`}
                data-testid={`buy-preset-${i}`}
                onClick={(e) => {
                  setPrefs({ presetIdx: i });
                  buy(tt, p, { source: 'token', t0: e.timeStamp });
                }}
              >
                {p}
              </Button>
            ))}
          </div>
          <AmountInput
            label="Custom amount"
            value={amount}
            onChange={setAmount}
            decimals={DENOM.exponent}
            symbol={DENOM.display}
            balance={quoteBal === null ? null : quoteBal.toString()}
            max={
              quoteBal === null
                ? null
                : (quoteBal > FEE_RESERVE ? quoteBal - FEE_RESERVE : 0n).toString()
            }
          />
        </>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Sell presets">
            {terminal.presets.sell.map((p) => (
              <Button
                key={p}
                variant="sell"
                size="md"
                className="preset-btn dg-mono"
                aria-label={`Sell ${p} %`}
                data-testid={`sell-preset-${p}`}
                onClick={(e) => sell(tt, pctToBps(p), { source: 'token', t0: e.timeStamp })}
              >
                {p}%
              </Button>
            ))}
            <Button
              variant="secondary"
              size="md"
              className="preset-btn"
              disabled={costs.size === 0}
              title="Sell enough to get back what the position cost"
              data-testid="sell-initials"
              onClick={(e) => sellInitials(tt, costs, { source: 'token', t0: e.timeStamp })}
            >
              Initials
            </Button>
          </div>
          <div className="grid gap-1">
            <label className="dg-field__label" htmlFor="sell-pct">
              Custom %{' '}
              {tokenBal !== null && (
                <span className="dg-field__aside">
                  Balance <span className="dg-mono">{formatAmount(tokenBal, token.decimals)}</span>
                </span>
              )}
            </label>
            <div className="dg-input dg-input--mono">
              <input
                id="sell-pct"
                className="dg-input__control"
                inputMode="decimal"
                placeholder="33"
                value={pct}
                onChange={(e) => setPct(sanitizeAmountTyping(e.target.value, 2))}
              />
              <span className="dg-input__affix">%</span>
            </div>
          </div>
        </>
      )}
      {!locked && (
        <>
          <dl className="dg-kv" aria-live="polite">
            <div className="dg-kv__row">
              <dt>Venue</dt>
              <dd className="dg-mono">
                {preview.s === 'ready'
                  ? preview.q.venue === 'curve'
                    ? 'Curve'
                    : 'Pool'
                  : venue === 'curve'
                    ? 'Curve'
                    : 'Pool'}
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Expected</dt>
              <dd className="dg-mono">
                {preview.s === 'ready'
                  ? side === 'buy'
                    ? `${formatAmount(preview.q.expectedOut, token.decimals)} ${symbol}`
                    : `${formatAmount(preview.q.expectedOut, DENOM.exponent)} ${DENOM.display}`
                  : '—'}
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Impact</dt>
              <dd
                className={cn(
                  'dg-mono',
                  preview.s === 'ready' && preview.q.priceImpactBps > 500 && 'dg-tone--down',
                )}
              >
                {preview.s === 'ready' ? formatBps(preview.q.priceImpactBps, 2) : '—'}
              </dd>
            </div>
            <div className="dg-kv__row">
              <dt>Fees</dt>
              <dd className="dg-mono">
                {preview.s === 'ready'
                  ? `${formatAmount(quoteFees(preview.q), DENOM.exponent)} ${DENOM.display}`
                  : '—'}
              </dd>
            </div>
          </dl>
          {preview.s === 'error' && (
            <p className="dg-field__error" role="alert">
              {preview.message}
            </p>
          )}
          {side === 'buy' ? (
            <Button
              variant="buy"
              size="lg"
              block
              disabled={!buyAmount || buyAmount <= 0n}
              data-testid="buy-custom"
              onClick={(e) => {
                if (buyAmount) buyBase(tt, buyAmount, { source: 'token', t0: e.timeStamp });
                setAmount('');
              }}
            >
              {buyAmount ? `Buy ${symbol}` : 'Enter amount'}
            </Button>
          ) : (
            <Button
              variant="sell"
              size="lg"
              block
              disabled={sellBps === null}
              onClick={(e) => {
                if (sellBps !== null) sell(tt, sellBps, { source: 'token', t0: e.timeStamp });
                setPct('');
              }}
            >
              {sellBps !== null ? `Sell ${pct}% ${symbol}` : 'Enter percent'}
            </Button>
          )}
          <button
            type="button"
            className="flex items-center gap-1.5 text-12 text-bone-dim hover:text-bone"
            onClick={() => setUi({ settings: true })}
          >
            <SlidersHorizontal size={12} strokeWidth={1.5} aria-hidden />
            Slippage {formatBps(slip, 1)} ({venue === 'curve' ? 'curve' : 'pool'}) · presets
          </button>
          <HotWalletNote className="text-12" />
        </>
      )}
    </div>
  );
}
