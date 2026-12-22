/**
 * Price alerts at runtime (P12 §2): a store over localStorage and a watcher mounted in the shell.
 * The watcher subscribes `token:{ta}` for every token with an armed alert and fires a browser
 * notification (plus an in-page toast) when a level is crossed. Nothing runs once the tab closes.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { useRouter } from '@tanstack/react-router';
import { BRAND, DENOM } from '@degen/config';
import { useDegen } from '@degen/react';
import { formatCompact, formatPrice } from '@degen/sdk/amount';
import type { TokenAddress } from '@degen/types';
import { toast } from '@degen/ui';
import {
  directionFor,
  evaluateAlerts,
  loadAlerts,
  MAX_ALERTS,
  notificationPermission,
  saveAlerts,
  type Observation,
  type PriceAlert,
} from '../lib/alerts';
import { tokenPath } from '../components/TokenTable';

/** At most this many tokens are watched (the hub allows 200 subscriptions per connection). */
export const MAX_WATCHED_TOKENS = 25;

interface AlertsState {
  list: PriceAlert[];
  add: (a: PriceAlert) => boolean;
  remove: (id: string) => void;
  /** arms a fired alert again; the direction is re-derived from the current value */
  rearm: (id: string, current: Observation) => void;
  replace: (list: PriceAlert[]) => void;
}

function persist(list: PriceAlert[]): PriceAlert[] {
  saveAlerts(list);
  return list;
}

export const useAlerts = create<AlertsState>((set, get) => ({
  list: loadAlerts(),
  add: (a) => {
    const cur = get().list;
    if (cur.length >= MAX_ALERTS) return false;
    set({ list: persist([a, ...cur]) });
    return true;
  },
  remove: (id) => set({ list: persist(get().list.filter((a) => a.id !== id)) }),
  rearm: (id, current) =>
    set({
      list: persist(
        get().list.map((a) =>
          a.id === id
            ? {
                ...a,
                firedAt: null,
                direction: directionFor(
                  a.metric === 'price' ? current.price : current.mcap,
                  a.level,
                ),
              }
            : a,
        ),
      ),
    }),
  replace: (list) => set({ list: persist(list) }),
}));

/** Last seen price and mcap per token: the reference for crossing detection. */
const lastSeen = new Map<string, Observation>();

/** Records the value an alert was created against, so the first live update can already cross. */
export function noteObservation(ta: TokenAddress, o: Observation): void {
  lastSeen.set(ta, o);
}

function levelText(a: PriceAlert): string {
  return a.metric === 'price' ? formatPrice(a.level) : formatCompact(a.level);
}

/** Notification text once the level is crossed. */
export function alertText(a: PriceAlert): string {
  const what = a.metric === 'price' ? 'price' : 'mcap';
  const verb = a.direction === 'above' ? 'rose to' : 'fell to';
  return `${a.symbol} ${what} ${verb} ${levelText(a)} ${DENOM.display}`;
}

/** What an armed alert waits for. */
export function alertSummary(a: PriceAlert): string {
  const what = a.metric === 'price' ? 'price' : 'mcap';
  const rel = a.direction === 'above' ? 'at or above' : 'at or below';
  return `${a.symbol} ${what} ${rel} ${levelText(a)} ${DENOM.display}`;
}

/** Tokens with armed alerts, most recent first, capped. */
export function watchedTokens(list: readonly PriceAlert[], cap = MAX_WATCHED_TOKENS): string[] {
  const out: string[] = [];
  for (const a of list) {
    if (a.firedAt !== null || out.includes(a.ta)) continue;
    out.push(a.ta);
    if (out.length >= cap) break;
  }
  return out;
}

export function AlertWatcher() {
  const { ws } = useDegen();
  const router = useRouter();
  const watched = useAlerts((s) => watchedTokens(s.list).join('|'));
  useEffect(() => {
    const tas = watched ? watched.split('|') : [];
    const offs = tas.map((ta) =>
      ws.subscribe(`token:${ta}`, (s) => {
        const next: Observation = { price: s.priceQuote, mcap: s.mcapQuote };
        const prev = lastSeen.get(ta) ?? null;
        lastSeen.set(ta, next);
        const store = useAlerts.getState();
        const { fired, list } = evaluateAlerts(store.list, ta, prev, next, Date.now());
        if (fired.length === 0) return;
        store.replace(list);
        for (const a of fired) {
          const body = alertText(a);
          toast.info(body, { mark: 'Alert' });
          if (notificationPermission() !== 'granted') continue;
          try {
            const n = new Notification(`${BRAND.short} Screener alert`, { body, tag: a.id });
            n.onclick = () => {
              window.focus();
              void router.navigate({ href: tokenPath(a.ta) });
              n.close();
            };
          } catch {
            // some in-app browsers expose Notification but refuse to construct it; the toast stays
          }
        }
      }),
    );
    return () => {
      for (const off of offs) off();
    };
  }, [watched, ws, router]);
  return null;
}
