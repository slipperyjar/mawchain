/**
 * Terminal alerts (P13 §4): a watchlist token migrates, a tracked wallet buys, a token's price or mcap
 * crosses a level, a position moves ±X %. Shown as a toast and a browser notification (sound per the
 * sound switch); they run while a terminal tab is open. Pure rules here, the runtime is
 * `data/alerts.tsx`. Levels compare Dec strings (no float).
 */
import { DENOM } from '@degen/config';
import { compareDec, toScaled } from '@degen/sdk/amount';
import type { TokenAddress } from '@degen/types';

export type LevelMetric = 'price' | 'mcap';
export type LevelDirection = 'above' | 'below';

export interface LevelAlert {
  id: string;
  ta: TokenAddress;
  symbol: string;
  metric: LevelMetric;
  direction: LevelDirection;
  /** DEGEN, Dec string */
  level: string;
  createdAt: number;
  firedAt: number | null;
}

export interface AlertSettings {
  /** a watchlist token graduates into a pool */
  migration: boolean;
  /** a tracked wallet buys */
  trackedBuys: boolean;
  /** smallest tracked buy that alerts, DEGEN ('0' = any) */
  trackedMinQuote: string;
  /** unrealized PnL of a position crosses +X % or −X %; null = off */
  positionPct: number | null;
  /** also show a browser notification (needs permission) */
  notify: boolean;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  migration: true,
  trackedBuys: true,
  trackedMinQuote: '0',
  positionPct: 50,
  notify: true,
};

/**
 * Each level alert listens to `token:{ta}`. With 100 tracked wallets, 5 trading wallets (2 channels
 * each) and a token page open, 20 levels keep the tab under the hub's 200 subscriptions (02 §4).
 */
export const MAX_LEVEL_ALERTS = 20;
const DEC_RE = /^\d{1,30}(\.\d{1,18})?$/;

export function isLevelAlert(v: unknown): v is LevelAlert {
  if (typeof v !== 'object' || v === null) return false;
  const a = v as LevelAlert;
  return (
    typeof a.id === 'string' &&
    typeof a.ta === 'string' &&
    typeof a.symbol === 'string' &&
    (a.metric === 'price' || a.metric === 'mcap') &&
    (a.direction === 'above' || a.direction === 'below') &&
    typeof a.level === 'string' &&
    DEC_RE.test(a.level) &&
    typeof a.createdAt === 'number' &&
    (a.firedAt === null || typeof a.firedAt === 'number')
  );
}

export function sanitizeAlertSettings(v: unknown): AlertSettings {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Partial<AlertSettings>;
  const pct = o.positionPct;
  return {
    migration: typeof o.migration === 'boolean' ? o.migration : DEFAULT_ALERT_SETTINGS.migration,
    trackedBuys:
      typeof o.trackedBuys === 'boolean' ? o.trackedBuys : DEFAULT_ALERT_SETTINGS.trackedBuys,
    trackedMinQuote:
      typeof o.trackedMinQuote === 'string' && DEC_RE.test(o.trackedMinQuote)
        ? o.trackedMinQuote
        : DEFAULT_ALERT_SETTINGS.trackedMinQuote,
    positionPct:
      pct === null
        ? null
        : typeof pct === 'number' && Number.isInteger(pct) && pct >= 1 && pct <= 1000
          ? pct
          : DEFAULT_ALERT_SETTINGS.positionPct,
    notify: typeof o.notify === 'boolean' ? o.notify : DEFAULT_ALERT_SETTINGS.notify,
  };
}

/** Direction implied by the level against the current value (above fires on the way up). */
export function directionFor(current: string, level: string): LevelDirection {
  return compareDec(level, current) >= 0 ? 'above' : 'below';
}

/** True when the move `prev → next` reaches the level in the alert's direction. */
export function crosses(
  prev: string | null,
  next: string,
  a: Pick<LevelAlert, 'direction' | 'level'>,
): boolean {
  if (a.direction === 'above')
    return compareDec(next, a.level) >= 0 && (prev === null || compareDec(prev, a.level) < 0);
  return compareDec(next, a.level) <= 0 && (prev === null || compareDec(prev, a.level) > 0);
}

/**
 * Position move alert: fires once when the unrealized % first reaches +X or −X (from inside the
 * band). Percents are Dec strings; `null` (no position) never fires.
 */
export function positionCrossing(
  prev: string | null,
  next: string | null,
  thresholdPct: number,
): 'up' | 'down' | null {
  if (next === null || prev === null) return null;
  const t = toScaled(String(thresholdPct), 2);
  const p = toScaled(prev, 2);
  const n = toScaled(next, 2);
  if (n >= t && p < t) return 'up';
  if (n <= -t && p > -t) return 'down';
  return null;
}

/** A tracked buy is worth an alert when it is at least the minimum (udegen vs DEGEN Dec). */
export function trackedBuyAlerts(quoteAmount: string, minQuoteDec: string): boolean {
  return BigInt(quoteAmount) >= toScaled(minQuoteDec, DENOM.exponent);
}
