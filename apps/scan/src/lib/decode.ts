/**
 * Decoding a tx for display: messages come packed (`Any` with protobuf bytes) from the block. Token
 * amounts need symbols and decimals, so the referenced tokens are found first (a walk over the
 * decoded message values for TAs and `t/…` denoms), fetched from the indexer, then every message is
 * decoded with that context. Unknown tokens fall back to base units (the SDK decoder's rule).
 */
import {
  addressKind,
  decodeMsg,
  lookupType,
  taFromDenom,
  type AnyLike,
  type DecodedMsg,
  type TokenInfo,
} from '@degen/sdk';

const MAX_DEPTH = 8;

/** Token addresses referenced anywhere in the messages (TA fields and `t/<ta>` denoms). */
export function referencedTokens(msgs: readonly AnyLike[]): string[] {
  const out = new Set<string>();
  const visit = (v: unknown, depth: number) => {
    if (depth > MAX_DEPTH || v === null || v === undefined) return;
    if (typeof v === 'string') {
      const ta = taFromDenom(v);
      if (ta) out.add(ta);
      else if (addressKind(v) === 'ta') out.add(v);
      return;
    }
    if (v instanceof Uint8Array || typeof v !== 'object') return;
    for (const x of Array.isArray(v) ? v : Object.values(v)) visit(x, depth + 1);
  };
  for (const m of msgs) {
    const type = lookupType(m.typeUrl);
    if (!type) continue;
    try {
      visit(m.value instanceof Uint8Array ? type.decode(m.value) : m.value, 0);
    } catch {
      // undecodable messages show as "Unknown message" anyway
    }
  }
  return [...out];
}

export type TokenMap = ReadonlyMap<string, TokenInfo>;

/** Decodes every message with symbols and decimals from `tokens` (keyed by TA). */
export function decodeAll(msgs: readonly AnyLike[], tokens: TokenMap): DecodedMsg[] {
  const ctx = {
    token: (denom: string) => {
      const ta = taFromDenom(denom);
      return ta ? tokens.get(ta) : undefined;
    },
  };
  return msgs.map((m) => decodeMsg(m, ctx));
}
