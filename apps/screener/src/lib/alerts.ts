/**
 * Price alerts (P12 §2): local browser notifications when the price or mcap crosses a level.
 * Alerts live in localStorage and only fire while a screener tab is open — the UI says so.
 * Crossing detection compares Dec strings (no float) between two consecutive observations.
 */
import { compareDec } from '@degen/sdk/amount';
import type { TokenAddress } from '@degen/types';
import { readJson, writeJson } from './storage';

export type AlertMetric = 'price' | 'mcap';
export type AlertDirection = 'above' | 'below';

export interface PriceAlert {
  id: string;
  ta: TokenAddress;
  symbol: string;
  metric: AlertMetric;
  direction: AlertDirection;
  /** Dec string in DEGEN */
  level: string;
  createdAt: number;
  /** set once it fired; fired alerts stay listed until removed or re-armed */
  firedAt: number | null;
}

const KEY = 'alerts';
export const MAX_ALERTS = 50;
const DEC_RE = /^\d{1,30}(\.\d{1,18})?$/;

function isAlert(v: unknown): v is PriceAlert {
  if (typeof v !== 'object' || v === null) return false;
  const a = v as PriceAlert;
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

export function loadAlerts(): PriceAlert[] {
  return readJson(KEY, [], (v): v is PriceAlert[] => Array.isArray(v) && v.every(isAlert));
}

export function saveAlerts(list: PriceAlert[]): void {
  writeJson(KEY, list.slice(0, MAX_ALERTS));
}

/**
 * Direction implied by where the level sits against the current value: a level above the current
 * value fires when the value rises to it, a level below fires when it falls to it.
 */
export function directionFor(current: string, level: string): AlertDirection {
  return compareDec(level, current) >= 0 ? 'above' : 'below';
}

/** True when the move from `prev` to `next` reaches the level in the alert's direction. */
export function crosses(
  prev: string | null,
  next: string,
  a: Pick<PriceAlert, 'direction' | 'level'>,
): boolean {
  if (a.direction === 'above') {
    return compareDec(next, a.level) >= 0 && (prev === null || compareDec(prev, a.level) < 0);
  }
  return compareDec(next, a.level) <= 0 && (prev === null || compareDec(prev, a.level) > 0);
}

export interface Observation {
  price: string;
  mcap: string;
}

/**
 * Applies one observation to the alerts of a token. Returns the alerts that fire now and the
 * updated list (fired ones get `firedAt`). Without a previous observation nothing fires: an alert
 * created on the wrong side of the level must not ring at once.
 */
export function evaluateAlerts(
  list: readonly PriceAlert[],
  ta: string,
  prev: Observation | null,
  next: Observation,
  now: number,
): { fired: PriceAlert[]; list: PriceAlert[] } {
  if (!prev) return { fired: [], list: list.slice() };
  const fired: PriceAlert[] = [];
  const out = list.map((a) => {
    if (a.ta !== ta || a.firedAt !== null) return a;
    const before = a.metric === 'price' ? prev.price : prev.mcap;
    const after = a.metric === 'price' ? next.price : next.mcap;
    if (!crosses(before, after, a)) return a;
    const done = { ...a, firedAt: now };
    fired.push(done);
    return done;
  });
  return { fired, list: out };
}

export function newAlertId(now: number, rand: () => number = Math.random): string {
  return `${now.toString(36)}-${Math.floor(rand() * 2 ** 32).toString(36)}`;
}

export function createAlert(
  p: {
    ta: TokenAddress;
    symbol: string;
    metric: AlertMetric;
    level: string;
    current: string;
  },
  now: number,
): PriceAlert {
  if (!DEC_RE.test(p.level)) throw new Error('level must be a positive decimal number');
  return {
    id: newAlertId(now),
    ta: p.ta,
    symbol: p.symbol,
    metric: p.metric,
    direction: directionFor(p.current, p.level),
    level: p.level,
    createdAt: now,
    firedAt: null,
  };
}

export type NotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function notificationPermission(): NotifyPermission {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export async function requestNotifyPermission(): Promise<NotifyPermission> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  return Notification.requestPermission();
}
