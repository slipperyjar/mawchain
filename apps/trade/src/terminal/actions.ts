/**
 * One-click trade entry points for the UI (Pulse quick buy, token page presets, hotkeys, tracker
 * "Copy buy", positions quick sell). They never wait for anything but the engine: no confirmation,
 * the trading wallet signs in this tab (P13 §1).
 */
import { useCallback } from 'react';
import type { Address, TokenAddress } from '@degen/types';
import { toast } from '@degen/ui';
import { buyPresetToBase, isBuyPreset } from '../lib/presets';
import { useUi } from '../state/ui';
import type { TradeIntent, TradeSource } from '../trade/engine';
import type { TradingWallet } from '../trade/wallets';
import { useTerminal } from './context';

export interface TradeToken {
  ta: TokenAddress;
  symbol: string;
  decimals: number;
}

export interface TradeOptions {
  source: TradeSource;
  /** `event.timeStamp` of the click or key press (latency budget start) */
  t0?: number;
  /** run on these wallets instead of the selection (positions quick sell) */
  wallets?: readonly Address[];
}

export function useTradeActions() {
  const t = useTerminal();
  const openWallet = useUi((s) => s.openWallet);

  const walletsFor = useCallback(
    (only?: readonly Address[]): TradingWallet[] | null => {
      const st = t.wallets.get();
      if (st.status !== 'unlocked') {
        toast.info(
          st.status === 'empty' ? 'Create a trading wallet first' : 'Unlock your trading wallets',
        );
        openWallet({ kind: 'manage' });
        return null;
      }
      t.wallets.touch();
      const list = only
        ? t.wallets.all().filter((w) => only.includes(w.address))
        : t.wallets.selected();
      if (list.length === 0) {
        toast.info('Pick a trading wallet');
        openWallet({ kind: 'manage' });
        return null;
      }
      return list;
    },
    [t, openWallet],
  );

  const run = useCallback(
    (token: TradeToken, intent: TradeIntent, o: TradeOptions) => {
      const wallets = walletsFor(o.wallets);
      if (!wallets) return;
      void t.engine.execute({
        ta: token.ta,
        symbol: token.symbol,
        decimals: token.decimals,
        wallets,
        intent,
        source: o.source,
        t0: o.t0,
      });
    },
    [t, walletsFor],
  );

  /** Buy for a DEGEN amount string (a preset or a typed amount). */
  const buy = useCallback(
    (token: TradeToken, degen: string, o: TradeOptions) => {
      if (!isBuyPreset(degen)) {
        toast.error('Enter an amount');
        return;
      }
      run(token, { side: 'buy', amount: buyPresetToBase(degen) }, o);
    },
    [run],
  );

  const buyBase = useCallback(
    (token: TradeToken, udegen: bigint, o: TradeOptions) => {
      if (udegen <= 0n) {
        toast.error('Enter an amount');
        return;
      }
      run(token, { side: 'buy', amount: udegen }, o);
    },
    [run],
  );

  /** Sell a percent (basis points) of what each wallet holds. */
  const sell = useCallback(
    (token: TradeToken, pctBps: number, o: TradeOptions) => run(token, { side: 'sell', pctBps }, o),
    [run],
  );

  /** Take out what the position cost (per wallet, udegen). */
  const sellInitials = useCallback(
    (token: TradeToken, costs: ReadonlyMap<Address, bigint>, o: TradeOptions) =>
      run(token, { side: 'initials', costs }, o),
    [run],
  );

  /** Pre-loads curve or pools so the click quotes from memory. */
  const prewarm = useCallback(
    (ta: TokenAddress) => void t.source.warm(ta).catch(() => undefined),
    [t],
  );

  return { buy, buyBase, sell, sellInitials, prewarm };
}
