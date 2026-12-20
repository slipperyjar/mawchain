/**
 * Cosmos coin strings from events ("100udegen,5t/maw1…") and typed event attributes
 * (SDK ≥ 0.50: every value is a JSON string, 01 §13).
 */

export interface Coin {
  denom: string;
  amount: bigint;
}

const COIN_RE = /^(\d+)([a-zA-Z][a-zA-Z0-9/:._-]{1,127})$/;

/** Parses a coins string; decimals (DecCoins like "1.5udegen") and junk are skipped. */
export function parseCoins(s: string | undefined | null): Coin[] {
  if (!s) return [];
  const out: Coin[] = [];
  for (const part of s.split(',')) {
    const m = COIN_RE.exec(part.trim());
    if (m) out.push({ amount: BigInt(m[1] as string), denom: m[2] as string });
  }
  return out;
}

export type Attrs = Record<string, string>;

/** Attribute list → map (later keys win, like CometBFT indexing). */
export function attrsOf(list: ReadonlyArray<{ key: string; value: string }> | undefined): Attrs {
  const out: Attrs = {};
  for (const a of list ?? []) out[a.key] = a.value;
  return out;
}

/** Decodes the JSON-encoded attributes of a typed event (`msg_index`/`mode` stay plain strings). */
export function typedAttrs(attrs: Attrs): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'msg_index' || k === 'mode') {
      out[k] = v;
      continue;
    }
    try {
      out[k] = JSON.parse(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}
