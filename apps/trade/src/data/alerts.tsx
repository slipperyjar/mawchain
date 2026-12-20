/**
 * Alerts runtime (P13 §4): watchlist token migrates, tracked wallet buys, price/mcap level crossed,
 * position moves ±X %. Each fires a toast, a browser notification when allowed and the tab is in
 * the background, and the tick sound when sound is on. Runs while a terminal tab is open.
 */
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DENOM } from '@degen/config';
import { degenKeys } from '@degen/react';
import { ratioToDec, toScaled } from '@degen/sdk/amount';
import type { Position, TokenWithStats, Trade } from '@degen/types';
import { cleanText, formatAmount, playSound, toast } from '@degen/ui';
import { crosses, positionCrossing, trackedBuyAlerts } from '../lib/alerts';
import { readJson, writeJson } from '../lib/storage';
import { useSettings } from '../state/settings';
import { useTracked } from '../state/tracked';
import { useWatchlist } from '../state/watchlist';
import { useTerminal, useTradingAddresses } from '../terminal/context';
import { usePortfolios } from './portfolio';
import { useTrackedFeed } from './tracked-feed';

/** Portfolio refresh for the position alert. */
const POSITION_POLL_MS = 30_000;
const MIGRATED_KEY = 'alerted-migrations';
const SCALE = 6;

export function notify(title: string, body: string, tag: string): void {
  toast.info(title, { description: body, mark: '[ ALERT ]' });
  playSound('tick');
  const { alerts } = useSettings.getState().prefs;
  if (
    alerts.notify &&
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted' &&
    document.visibilityState !== 'visible'
  ) {
    try {
      new Notification(title, { body, tag });
    } catch {
      // some in-app browsers expose the API but refuse to show notifications
    }
  }
}

/** Unrealized PnL of an indexer position in percent of its cost basis (2 digits), or null. */
export function unrealizedPct(
  p: Pick<Position, 'balance' | 'costBasisQuote' | 'unrealizedPnlQuote'>,
): string | null {
  const cost = toScaled(p.costBasisQuote, SCALE);
  if (BigInt(p.balance) <= 0n || cost <= 0n) return null;
  return ratioToDec(toScaled(p.unrealizedPnlQuote, SCALE) * 100n, cost, 2);
}

const isStringList = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null;

function useMigrationAlerts() {
  const { ws } = useTerminal();
  const on = useSettings((s) => s.prefs.alerts.migration);
  const count = useWatchlist((s) => s.tas.length);
  const watching = on && count > 0;
  useEffect(() => {
    if (!watching) return;
    const done = new Set(readJson<string[]>(MIGRATED_KEY, [], isStringList));
    return ws.subscribe('pulse:migrated', (u) => {
      const t = u.item;
      if (u.op !== 'upsert' || !t.ta || done.has(t.ta)) return;
      if (!useWatchlist.getState().tas.includes(t.ta) || !t.stats.curve?.complete) return;
      done.add(t.ta);
      writeJson(MIGRATED_KEY, [...done].slice(-500));
      notify(
        `$${cleanText(t.symbol, 12)} migrated`,
        'Trading moved to the Swap pool.',
        `mig:${t.ta}`,
      );
    });
  }, [watching, ws]);
}

function useTrackedBuyAlerts() {
  const qc = useQueryClient();
  const { api } = useTerminal();
  useEffect(
    () =>
      useTrackedFeed.subscribe((s, prev) => {
        if (s.lastLive === prev.lastLive) return;
        const { alerts } = useSettings.getState().prefs;
        if (!alerts.trackedBuys) return;
        const tracked = useTracked.getState().byAddress();
        for (const t of s.lastLive as Trade[]) {
          if (t.side !== 'buy' || !trackedBuyAlerts(t.quoteAmount, alerts.trackedMinQuote))
            continue;
          const w = tracked.get(t.trader);
          if (!w) continue;
          const who = w.label || `${t.trader.slice(0, 10)}…`;
          const amount = `${formatAmount(t.quoteAmount, DENOM.exponent)} ${DENOM.display}`;
          void qc
            .fetchQuery({
              queryKey: degenKeys.token(t.ta),
              queryFn: ({ signal }) => api.token(t.ta, signal),
              staleTime: 60_000,
            })
            .then((tok: TokenWithStats) => `$${cleanText(tok.symbol, 12)}`)
            .catch(() => 'a token')
            .then((sym) => notify(`${who} bought ${sym}`, amount, `buy:${t.id}`));
        }
      }),
    [qc, api],
  );
}

function useLevelAlerts() {
  const { ws } = useTerminal();
  const levels = useSettings((s) => s.prefs.levels);
  const key = [...new Set(levels.filter((l) => l.firedAt === null).map((l) => l.ta))].join('|');
  const prev = useRef(new Map<string, string>());
  useEffect(() => {
    const offs: Array<() => void> = [];
    for (const ta of key ? key.split('|') : []) {
      try {
        offs.push(
          ws.subscribe(`token:${ta}`, (s) => {
            const st = useSettings.getState();
            for (const l of st.prefs.levels) {
              if (l.ta !== ta || l.firedAt !== null) continue;
              const value = l.metric === 'price' ? s.priceQuote : s.mcapQuote;
              const before = prev.current.get(l.id) ?? null;
              prev.current.set(l.id, value);
              if (!crosses(before, value, l)) continue;
              st.markLevelFired(l.id, Date.now());
              notify(
                `$${l.symbol} ${l.metric} ${l.direction} ${l.level} ${DENOM.display}`,
                `Now ${value} ${DENOM.display}`,
                `lvl:${l.id}`,
              );
            }
          }),
        );
      } catch {
        // over the socket's subscription limit: this level waits for a free slot
      }
    }
    return () => {
      for (const off of offs) off();
    };
  }, [key, ws]);
}

function usePositionAlerts() {
  const threshold = useSettings((s) => s.prefs.alerts.positionPct);
  const addresses = useTradingAddresses();
  const portfolios = usePortfolios(threshold === null ? [] : addresses, POSITION_POLL_MS);
  const prev = useRef(new Map<string, string | null>());
  useEffect(() => {
    if (threshold === null) return;
    for (const [addr, v] of portfolios) {
      for (const p of v.portfolio?.positions ?? []) {
        const k = `${addr}:${p.ta}`;
        const pct = unrealizedPct(p);
        // the first reading only sets the baseline
        const before = prev.current.has(k) ? (prev.current.get(k) ?? null) : pct;
        prev.current.set(k, pct);
        const dir = positionCrossing(before, pct, threshold);
        if (dir)
          notify(
            `$${cleanText(p.symbol, 12)} ${dir === 'up' ? '+' : '−'}${threshold} %`,
            `Unrealized PnL ${pct ?? ''} %`,
            `pos:${k}:${dir}`,
          );
      }
    }
  }, [portfolios, threshold]);
}

export function AlertsRuntime() {
  useMigrationAlerts();
  useTrackedBuyAlerts();
  useLevelAlerts();
  usePositionAlerts();
  return null;
}
