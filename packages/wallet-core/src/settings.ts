/**
 * User settings (P08 §2.9). Network parameters still come only from `@degen/config`: the user
 * picks one of its environments, and may point the wallet at their own node (with a warning).
 */
import { ENVS, getEnv, type DegenEnv } from '@degen/config';
import {
  AUTO_LOCK_DEFAULT_MINUTES,
  AUTO_LOCK_MAX_MINUTES,
  AUTO_LOCK_MIN_MINUTES,
} from './constants.ts';

/** How numbers are written: 1,234.5 (`en`), 1.234,5 (`eu`) or 1 234,5 (`space`). */
export type NumberStyle = 'en' | 'eu' | 'space';

export interface CustomNode {
  /** Cosmos REST (gRPC-gateway) base URL: balances, simulate, broadcast, module queries. */
  rest: string;
  /** Optional Indexer API base URL with `/v1`; the environment's API is used when empty. */
  api: string | null;
}

export interface WalletSettings {
  env: DegenEnv;
  customNode: CustomNode | null;
  autoLockMinutes: number;
  numberStyle: NumberStyle;
  sound: boolean;
}

export function defaultSettings(): WalletSettings {
  return {
    env: getEnv(),
    customNode: null,
    autoLockMinutes: AUTO_LOCK_DEFAULT_MINUTES,
    numberStyle: 'en',
    sound: false,
  };
}

const URL_RE = /^https?:\/\/[^\s/?#@]+(?::\d{1,5})?(?:\/[^\s?#]*)?$/;

/** Validates a custom node URL: http(s) only, no credentials, no query or fragment. */
export function normalizeNodeUrl(input: string): string {
  const s = input.trim().replace(/\/+$/, '');
  if (!URL_RE.test(s)) throw new Error('Enter an http(s) URL without credentials or query');
  const u = new URL(s);
  if (u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) {
    throw new Error('Plain http is allowed only for localhost; use https');
  }
  return s;
}

/** Merges a patch into settings, clamping and validating every field. */
export function applySettings(
  current: WalletSettings,
  patch: Partial<WalletSettings>,
): WalletSettings {
  const next: WalletSettings = { ...current, ...patch };
  if (!(ENVS as readonly string[]).includes(next.env)) next.env = current.env;
  const m = Math.round(Number(next.autoLockMinutes));
  next.autoLockMinutes = Number.isFinite(m)
    ? Math.min(AUTO_LOCK_MAX_MINUTES, Math.max(AUTO_LOCK_MIN_MINUTES, m))
    : AUTO_LOCK_DEFAULT_MINUTES;
  if (!['en', 'eu', 'space'].includes(next.numberStyle)) next.numberStyle = 'en';
  next.sound = Boolean(next.sound);
  if (next.customNode) {
    next.customNode = {
      rest: normalizeNodeUrl(next.customNode.rest),
      api: next.customNode.api ? normalizeNodeUrl(next.customNode.api) : null,
    };
  }
  return next;
}

export function loadSettings(raw: unknown): WalletSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  try {
    return applySettings(base, raw as Partial<WalletSettings>);
  } catch {
    return { ...applySettings(base, { ...(raw as Partial<WalletSettings>), customNode: null }) };
  }
}
