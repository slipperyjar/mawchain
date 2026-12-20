/**
 * Name records (01 §9): parsing the avatar reference and validating each field with the SDK
 * builder, so the form refuses exactly what `MsgSetRecords` would refuse on chain.
 */
import { msgs } from '@degen/sdk';
import { ValidationError, cleanText, hasUnsafeChars, isTA } from '@degen/sdk/core';

export type RecordKey = 'avatar' | 'x' | 'telegram' | 'website' | 'text';
export type RecordsInput = Record<RecordKey, string>;

export const RECORD_KEYS: readonly RecordKey[] = ['avatar', 'x', 'telegram', 'website', 'text'];
export const TEXT_MAX = 256;

export const EMPTY_RECORDS: RecordsInput = {
  avatar: '',
  x: '',
  telegram: '',
  website: '',
  text: '',
};

export function toRecordsInput(
  r: Partial<Record<RecordKey, string>> | undefined | null,
): RecordsInput {
  return {
    avatar: r?.avatar ?? '',
    x: r?.x ?? '',
    telegram: r?.telegram ?? '',
    website: r?.website ?? '',
    text: r?.text ?? '',
  };
}

/**
 * `nft:{collection}/{id}` → parts; null when malformed (01 §9). A Collection Address has the
 * shape of a TA (32 bytes, 01 §2.4); the id is decimal without leading zeros.
 */
export function parseAvatar(ref: string): { collection: string; id: string } | null {
  const m = /^nft:([^/]+)\/(0|[1-9]\d*)$/.exec(ref);
  if (!m || !isTA(m[1] as string)) return null;
  return { collection: m[1] as string, id: m[2] as string };
}

export function avatarRef(collection: string, id: string): string {
  return `nft:${collection}/${id}`;
}

/** Trimmed values; the chain stores empty strings for unset records. */
export function normalizeRecords(r: RecordsInput): RecordsInput {
  return {
    avatar: r.avatar.trim(),
    x: r.x.trim(),
    telegram: r.telegram.trim(),
    website: r.website.trim(),
    text: r.text.replace(/\r\n/g, '\n').trim(),
  };
}

const FIELD_ERR = /records\.(\w+):\s*(.*)$/;

/**
 * Per-field errors: each non-empty field is run alone through `msgs.names.setRecords`. Empty means
 * "unset", which is always valid. The text field is also checked for invisible characters, which
 * the chain refuses (01 §6 name rules).
 */
export function validateRecords(
  owner: string,
  name: string,
  r: RecordsInput,
): Partial<Record<RecordKey, string>> {
  const errors: Partial<Record<RecordKey, string>> = {};
  const v = normalizeRecords(r);
  for (const key of RECORD_KEYS) {
    const value = v[key];
    if (!value) continue;
    if (key === 'avatar' && !parseAvatar(value)) {
      errors.avatar = 'Pick one of your NFTs';
      continue;
    }
    if (key === 'text') {
      if ([...value].length > TEXT_MAX) {
        errors.text = `At most ${TEXT_MAX} characters`;
        continue;
      }
      if (hasUnsafeChars(value.replace(/\n/g, ''))) {
        errors.text = 'Remove invisible or direction-changing characters';
        continue;
      }
    }
    try {
      msgs.names.setRecords({ owner, name, records: { [key]: value } });
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      const m = FIELD_ERR.exec(e.message);
      errors[key] = cleanText(m ? m[2] : e.message, 140) || 'Invalid value';
    }
  }
  return errors;
}

/** Display text of a record link: host + path, never the scheme or query. */
export function linkLabel(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    return cleanText(`${u.host}${path}`, 48);
  } catch {
    return cleanText(url, 48);
  }
}

/** Only https links are rendered as anchors (the chain refuses other schemes; defence in depth). */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
