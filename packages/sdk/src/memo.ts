/**
 * App tag in tx memos (02 §1.6): `degen:app=<id>;v=1[;key=value…][ | user memo]`.
 * The indexer parses the same format into `trades.app` / `activity.app` and the extra pairs.
 */
import { MEMO_APP_TAG_PREFIX } from '@degen/config';
import type { AppId } from '@degen/types';
import { ValidationError } from './errors.ts';
import { cleanText } from './text.ts';

export const APP_IDS = [
  'wallet',
  'swap',
  'pump',
  'trade',
  'screener',
  'nft',
  'bridge',
  'names',
  'faucet',
  'quests',
  'bot',
] as const satisfies readonly AppId[];

export const MEMO_VERSION = 1;
export const USER_MEMO_SEPARATOR = ' | ';
/** Cosmos SDK default auth param max_memo_characters. */
export const MAX_MEMO_CHARS = 256;

const KEY_RE = /^[a-z][a-z0-9_]{0,15}$/;
const VALUE_RE = /^[A-Za-z0-9._\-/]{1,96}$/;

export function isAppId(value: unknown): value is AppId {
  return typeof value === 'string' && (APP_IDS as readonly string[]).includes(value);
}

export interface MemoParts {
  app: AppId;
  /** Extra pairs after v=1, e.g. `{ boost: '<ta>' }` (P12) or `{ ref: '<code>' }` (P18). */
  extras?: Record<string, string>;
  /** Free text typed by the user; control/bidi/zero-width characters are stripped. */
  user?: string;
}

/** Builds the memo of an app tx. Throws when the result exceeds the chain limit. */
export function buildMemo({ app, extras = {}, user }: MemoParts): string {
  if (!isAppId(app)) throw new ValidationError(`unknown app id "${String(app)}"`);
  let memo = `${MEMO_APP_TAG_PREFIX}${app};v=${MEMO_VERSION}`;
  for (const [k, v] of Object.entries(extras)) {
    if (k === 'app' || k === 'v' || !KEY_RE.test(k))
      throw new ValidationError(`bad memo key "${k}"`);
    if (!VALUE_RE.test(v)) throw new ValidationError(`bad memo value for "${k}"`);
    memo += `;${k}=${v}`;
  }
  const text = cleanText(user);
  if (text) memo += `${USER_MEMO_SEPARATOR}${text}`;
  if ([...memo].length > MAX_MEMO_CHARS) {
    throw new ValidationError(`memo is longer than ${MAX_MEMO_CHARS} characters`);
  }
  return memo;
}

export interface ParsedMemo {
  app: AppId | null;
  version: number | null;
  extras: Record<string, string>;
  user: string;
}

/** Parses any memo; memos without our tag come back with `app: null` and the text in `user`. */
export function parseMemo(memo: string | null | undefined): ParsedMemo {
  const raw = memo ?? '';
  if (!raw.startsWith(MEMO_APP_TAG_PREFIX)) {
    return { app: null, version: null, extras: {}, user: cleanText(raw) };
  }
  const sep = raw.indexOf(USER_MEMO_SEPARATOR);
  const tag = sep >= 0 ? raw.slice(0, sep) : raw;
  const user = sep >= 0 ? cleanText(raw.slice(sep + USER_MEMO_SEPARATOR.length)) : '';
  const [appValue = '', ...pairs] = tag.slice(MEMO_APP_TAG_PREFIX.length).split(';');
  const app: AppId | null = isAppId(appValue) ? appValue : null;
  const extras: Record<string, string> = {};
  let version: number | null = null;
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const k = pair.slice(0, eq);
    const v = pair.slice(eq + 1);
    if (k === 'v') version = /^\d+$/.test(v) ? Number(v) : null;
    else if (k !== 'app' && KEY_RE.test(k) && VALUE_RE.test(v)) extras[k] = v;
  }
  if (app === null) return { app: null, version: null, extras: {}, user: cleanText(raw) };
  return { app, version, extras, user };
}
